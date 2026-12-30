import {mainFrame, readableFrame} from './content/frames.js';
import {OWN} from './content/structure.js';
import {shouldTranslate} from './rules.js';

const PROBE = 'immersive:document-probe';
const HELLO = 'immersive:document-ready';
const COMMAND = 'frame:command';
const STATUS = 'frame:status';
const token = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

function watchLayout(check, watchScroll = false) {
  let timer;
  const schedule = () => {
    if (!timer) timer = setTimeout(() => { timer = null; check(); }, 160);
  };
  const observer = new MutationObserver(changes => {
    for (const change of changes) {
      if (change.target.nodeType === 1 && change.target.closest(OWN)) continue;
      if (change.type === 'childList' && [...change.addedNodes, ...change.removedNodes]
        .every(n => n.nodeType === 1 && n.matches(OWN))) continue;
      schedule();
      break;
    }
  });
  observer.observe(document.body, {childList:true, subtree:true, characterData:true,
    attributes:true, attributeFilter:['hidden','aria-hidden','class','style','src','contenteditable','translate']});
  window.addEventListener('resize', schedule);
  if (watchScroll) window.addEventListener('scroll', schedule, true);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    if (watchScroll) window.removeEventListener('scroll', schedule, true);
  };
}

// The page can see a discovery challenge, but never the document's private
// address. Only userscript storage can deliver an activation or a command.
export function connectDocument(start) {
  if (typeof GM_addValueChangeListener !== 'function' || window.origin === 'null') return;
  if (parent !== top) {
    // Support a second document inside a same-origin wrapper (e.g. Stitch).
    try {
      if (parent.parent !== top || parent.location.origin !== location.origin) return;
    } catch { return; }
  }
  let challenge, origin, id, receive, timer, pending, previous, listening, stopWatching;
  const channel = {connected:false, report};
  function report(enabled, manual, status) {
    if (!channel.connected) return;
    pending = {id, enabled, manual, status};
    if (!timer) timer = setTimeout(() => {
      timer = null;
      const text = JSON.stringify(pending);
      if (text === previous || !channel.connected) return;
      previous = text;
      GM_setValue(STATUS, pending);
    }, 60);
  }
  function stop() {
    if (!id) return;
    const old = id;
    id = null;
    clearTimeout(timer);
    timer = null;
    channel.connected = false;
    receive?.({action:'disconnect'});
    GM_setValue(STATUS, {id:old, detached:true});
  }
  function check() {
    if (!challenge) return;
    if ((parent !== top && mainFrame(parent.document)?.element !== window.frameElement) ||
        !readableFrame(origin)) return stop();
    if (!id) {
      id = token();
      GM_setValue(STATUS, {id, ready:challenge});
    }
  }
  function command(_key, _old, message) {
    if (!id || message?.id !== id) return;
    if (message.action === 'disconnect') {
      challenge = null;
      stopWatching?.();
      stopWatching = null;
      stop();
    } else if (message.action === 'connect') {
      channel.connected = true;
      channel.origin = origin;
      channel.initial = message;
      if (receive) receive(message);
      else receive = start(channel);
    } else if (channel.connected) receive(message);
  }
  window.addEventListener('message', event => {
    if (!event.isTrusted || event.source !== top || !/^https?:\/\//.test(event.origin) ||
        event.data?.type !== PROBE || channel.connected || typeof event.data.challenge !== 'string' ||
        !/^\d{1,10}(-\d{1,10}){3}$/.test(event.data.challenge)) return;
    if (!listening) {
      GM_addValueChangeListener(COMMAND, command);
      listening = true;
    }
    stopWatching ??= watchLayout(check);
    origin = event.origin;
    challenge = event.data.challenge;
    id = null;
    check();
  });
  // No URL, page text or settings leave the frame. This wakes a parent that
  // reached document-idle before its child.
  top.postMessage(HELLO, '*');
}

export function observeFrames(prefs, attach, detach, update) {
  if (typeof GM_addValueChangeListener !== 'function') return;
  let candidate, challenge, id, stopWatching, listening;
  let sequence = 0, manual = null, enabled = false;
  let status = {text:'正在识别文档', failure:''};
  function send(action, key) {
    if (id) GM_setValue(COMMAND, {id, sequence:++sequence, action, key, manual, allowAuto:shouldTranslate(prefs)});
  }
  function release() {
    if (!id) return;
    send('disconnect');
    id = null;
    // A manual opt-in is for this document only. Preserve an explicit stop.
    detach(manual === false ? false : null);
  }
  function inspect(retry = false) {
    const next = mainFrame(document);
    if (!document.getElementsByTagName('iframe').length) {
      stopWatching?.();
      stopWatching = null;
    } else if (!stopWatching) {
      stopWatching = watchLayout(inspect, true);
    }
    if (next?.element === candidate?.element && next?.origin === candidate?.origin && (!retry || !next)) return;
    release();
    candidate = next;
    challenge = null;
    if (!next) return;
    if (!listening) {
      GM_addValueChangeListener(STATUS, onStatus);
      listening = true;
    }
    challenge = token();
    const message = {type:PROBE, challenge};
    const target = next.element.contentWindow;
    target.postMessage(message, next.origin);
    // A document behind a wrapper must validate the inner frame's geometry too.
    for (let i = 0; i < Math.min(target.length, 8); i++) target[i].postMessage(message, next.origin);
  }
  function onStatus(_key, _old, next) {
    if (challenge && next?.ready === challenge && !id && candidate.element.isConnected &&
        mainFrame(document)?.element === candidate.element) {
      id = next.id;
      manual = attach(host);
      enabled = manual ?? shouldTranslate(prefs);
      send('connect');
      update();
    } else if (id && next?.id === id) {
      if (next.detached) return release();
      enabled = next.enabled;
      manual = next.manual;
      status = next.status;
      update();
    }
  }
  const host = {
    get enabled() { return enabled; },
    toggle() {
      manual = enabled = !enabled;
      send('toggle');
      update();
    },
    toggleHovered() { send('hover'); },
    refresh() { send('sync'); },
    actions: {
      status: () => status,
      retry: () => send('retry'),
      changed: key => send('sync', key),
      automation: resume => send('sync', resume ? 'resume' : 'automation'),
      switchProvider(next, config) {
        if (prefs.setProvider(next, config)) send('sync', 'provider');
      },
    },
  };
  window.addEventListener('message', event => {
    if (!event.isTrusted || event.data !== HELLO || event.source?.top !== window || event.source === window) return;
    const target = candidate?.element.contentWindow;
    inspect(!id || target === event.source || target === event.source.parent);
  });
  document.addEventListener('load', event => {
    if (event.target instanceof HTMLIFrameElement) inspect(!id);
  }, true);
  inspect();
}

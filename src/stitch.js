// The outer site owns the menus and settings tab. Only the document frame
// starts a reader. Page messages can announce a frame, never start translation
// manually, change preferences, or carry credentials or document text.
import {STITCH, DOCS, docsPath} from './content/sites/stitch.js';
import {shouldTranslate} from './rules.js';

const HELLO = 'immersive:stitch-docs';
const COMMAND = 'stitch:command';
const STATUS = 'stitch:status';

export function connectDocument(start) {
  if (location.origin !== DOCS || !docsPath.test(location.pathname) ||
      !document.querySelector('main[data-pagefind-body]')) return;
  // Stitch currently nests the docs inside a second app-companion frame.
  if (parent !== top) {
    try {
      if (parent.parent !== top || parent.location.origin !== DOCS || !docsPath.test(parent.location.pathname)) return;
    } catch { return; }
  }
  const ancestors = location.ancestorOrigins;
  if (ancestors?.length && ancestors[ancestors.length - 1] !== STITCH) return;
  const id = crypto.randomUUID();
  let receive, timer, pending, previous;
  function report(enabled, manual, status) {
    pending = {id, enabled, manual, status};
    // Coalesce per-paragraph progress. Only the latest summary is retained.
    if (!timer) timer = setTimeout(() => {
      timer = null;
      const text = JSON.stringify(pending);
      if (text === previous) return;
      previous = text;
      GM_setValue(STATUS, pending);
    }, 60);
  }
  GM_addValueChangeListener(COMMAND, (_key, _old, message) => {
    if (message?.id !== id || !docsPath.test(location.pathname)) return;
    if (!receive && message.action === 'connect') {
      clearInterval(repeat);
      receive = start({report, initial:message});
    } else if (receive) receive(message);
  });
  // Either userscript may reach document-idle first.
  const announce = () => top.postMessage({type:HELLO, id}, STITCH);
  const repeat = setInterval(announce, 500);
  setTimeout(() => clearInterval(repeat), 15000);
  announce();
}

export function stitchHost(prefs, update) {
  let id, sequence = 0, manual = null, enabled = false;
  let status = {text:'等待 Stitch 文档加载', failure:''};
  function send(action, key) {
    if (id) GM_setValue(COMMAND, {id, sequence:++sequence, action, key, manual, allowAuto:shouldTranslate(prefs)});
  }
  window.addEventListener('message', event => {
    if (!event.isTrusted || event.origin !== DOCS || event.source?.top !== window || event.data?.type !== HELLO ||
        !docsPath.test(location.pathname) || typeof event.data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(event.data.id)) return;
    id = event.data.id;
    send('connect');
  });
  GM_addValueChangeListener(STATUS, (_key, _old, next) => {
    if (!id || next?.id !== id) return;
    enabled = next.enabled;
    manual = next.manual;
    status = next.status;
    update();
  });
  return {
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
}

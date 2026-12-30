import {Preferences, readDomains} from './preferences.js';
import {blockedBy, normalizeLanguage, shouldTranslate} from './rules.js';
import {EXCLUDED} from './content/structure.js';
import {closestBlock} from './content/sites/index.js';
import {readBlock} from './content/blocks.js';
import {google} from './translation/google.js';
import {openAI} from './translation/openai.js';
import {clearMemory, watchCache} from './translation/cache.js';
import {Reading} from './reading.js';
import {paintProgress, removeProgress, readingStatus} from './progress.js';
import {openSettings, reportStatus, syncSettings} from './settings/bridge.js';
import {connectDocument, observeFrames} from './frames.js';

function start(frame) {
  const prefs = new Preferences(frame?.origin);
  let host;
  let session = null;
  let automatic = frame?.initial.manual == null;
  let allowAuto = frame?.initial.allowAuto ?? true;
  let toggleMenuId, toggleMenuLabel, painting = false;

  function createReading(full) {
    const service = prefs.activeApi ? openAI(prefs.activeApi) : google;
    return new Reading({full, prefs, service, onChange:updateUI, onEmpty:() => setPage(false)});
  }

  function setPage(enabled) {
    removeProgress();
    session?.stop();
    session = enabled ? createReading(true) : null;
    updateUI();
  }

  function recheckLanguage() {
    const lang = normalizeLanguage(document.documentElement.lang);
    if (lang === prefs.pageLanguage) return;
    prefs.pageLanguage = lang;
    if (automatic) applyAutomatic();
    syncSettings();
  }

  function applyAutomatic(restart = false) {
    if (host) return host.refresh();
    if (frame && !frame.connected) return;
    const blocked = frame && (blockedBy(location.hostname, prefs.excludedDomains) ||
      GM_getValue(prefs.siteKeyFor(location.origin), null) === false);
    const enabled = allowAuto && shouldTranslate(prefs) && !blocked;
    if (restart || enabled !== !!session) setPage(enabled);
  }

  function changeAutomation(resume) {
    // Keep manual translations and don't undo a manual stop on unrelated edits.
    if (resume && !session) automatic = true;
    if (automatic) applyAutomatic();
  }

  function toggleParagraph(element) {
    if (!element || element.closest(EXCLUDED)) return;
    const el = closestBlock(element, session?.rule);
    if (!el || !readBlock(el, prefs, {manual:true}).length) return;
    if (!session) {
      automatic = false;
      session = createReading(false);
    }
    session.toggle(el);
  }

  function restartReading() {
    if (!session) return;
    const { full, exceptions, manual } = session;
    setPage(full);
    if (full) session.exceptions = exceptions;
    manual.forEach(toggleParagraph);
  }

  function switchProvider(next, config) {
    const previousKey = prefs.api?.key;
    if (!prefs.setProvider(next, config)) return;
    providerChanged(previousKey);
  }

  function providerChanged(previousKey) {
    if (previousKey !== prefs.api?.key) clearMemory();
    if (automatic) applyAutomatic(true);
    else restartReading();
    updateUI();
  }

  const local = {
    switchProvider,
    automation: changeAutomation,
    retry: () => session?.retry(),
    status: () => readingStatus(session),
    changed(key) {
      switch (key) {
        case 'style':
        case 'font': return session?.restyle();
        case 'target': return restartReading();
        case 'minParagraphWords': return session?.full && session.refilter();
        case 'defaultTranslate': return changeAutomation(prefs.defaultTranslate && prefs.siteAuto == null);
        case 'siteAuto': return changeAutomation(prefs.siteAuto ?? prefs.defaultTranslate);
      }
    },
  };
  // Settings tabs can stay open while a late iframe replaces the reader.
  const actions = Object.fromEntries(Object.keys(local).map(key =>
    [key, (...args) => (host?.actions ?? local)[key](...args)]));

  function updateUI() {
    // Reuse the same command so its position stays fixed while translating.
    const label = (host ? host.enabled : session) ? '恢复原文' : '翻译正文';
    if (!frame && label !== toggleMenuLabel) {
      toggleMenuId = GM_registerMenuCommand(label, togglePage, toggleMenuId == null ? undefined : {id:toggleMenuId});
      toggleMenuLabel = label;
    }
    if (painting) return;
    painting = true;
    queueMicrotask(() => {
      painting = false;
      paintProgress(session);
      if (frame) frame.report(!!session, automatic ? null : !!session?.full, actions.status());
      else reportStatus(actions.status);
    });
  }

  const togglePage = () => {
    if (host) return host.toggle();
    automatic = false;
    setPage(!session);
  };
  function toggleHovered() {
    const hovered = document.querySelectorAll(':hover');
    const el = hovered[hovered.length - 1];
    toggleParagraph(el?.closest('[data-duidu-text]')?.parentElement || el);
  }
  document.addEventListener('keydown', e => {
    if (frame && !frame.connected) return;
    if (!e.isTrusted || e.isComposing || e.repeat || e.defaultPrevented || e.target.closest?.('[data-duidu-ui]')) return;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['KeyS', 'KeyQ'].includes(e.code)) return;
    if (e.target.isContentEditable || e.target.closest?.('input,textarea,select,[role="textbox"]')) return;
    e.preventDefault();
    if (e.code === 'KeyS') togglePage();
    else if (host) host.toggleHovered();
    else toggleHovered();
  }, true);

  new MutationObserver(recheckLanguage).observe(document.documentElement, {attributeFilter:['lang']});
  watchCache(syncSettings);
  if (automatic) applyAutomatic();
  else setPage(frame.initial.manual);
  updateUI();
  if (frame) return message => {
    if (message.action === 'disconnect') return setPage(false);
    if (message.action === 'connect') {
      Object.assign(prefs, new Preferences(frame.origin));
      automatic = message.manual == null;
      allowAuto = message.allowAuto;
      if (automatic) return applyAutomatic(true);
      return setPage(message.manual);
    }
    if (message.action === 'toggle') {
      automatic = false;
      return setPage(message.manual);
    }
    if (message.action === 'retry') return actions.retry();
    if (message.action === 'hover') return toggleHovered();
    if (message.action !== 'sync') return;
    allowAuto = message.allowAuto;
    const saved = new Preferences(frame.origin);
    if (message.key === 'provider') {
      const previousKey = prefs.api?.key;
      Object.assign(prefs, saved);
      providerChanged(previousKey);
    } else if (!message.key || ['resume','automation'].includes(message.key)) {
      prefs.excludedDomains = saved.excludedDomains;
      prefs.excludedLanguages = saved.excludedLanguages;
      changeAutomation(message.key === 'resume');
    } else {
      prefs[message.key] = saved[message.key];
      actions.changed(message.key);
    }
  };
  observeFrames(prefs, controller => {
    const manual = automatic ? null : !!session?.full;
    host = controller;
    setPage(false);
    return manual;
  }, manual => {
    host = null;
    automatic = manual == null;
    if (automatic) applyAutomatic();
    else setPage(manual);
    updateUI();
  }, updateUI);
  GM_registerMenuCommand('打开设置', () => {
    prefs.excludedDomains = readDomains();
    if (automatic) applyAutomatic();
    openSettings(prefs, actions);
  });
}

if (document.body && document.contentType === 'text/html') {
  if (window === window.top) start();
  else connectDocument(start);
}

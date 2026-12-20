import {Preferences, readDomains} from './preferences.js';
import {normalizeLanguage, shouldTranslate} from './rules.js';
import {EXCLUDED} from './content/structure.js';
import {closestBlock} from './content/sites/index.js';
import {readBlock} from './content/blocks.js';
import {google} from './translation/google.js';
import {openAI} from './translation/openai.js';
import {clearMemory, watchCache} from './translation/cache.js';
import {Reading} from './reading.js';
import {paintProgress, removeProgress, readingStatus} from './progress.js';
import {openSettings, reportStatus, syncSettings} from './settings/bridge.js';

function start() {
  if (window.top !== window.self || !document.body || document.contentType !== 'text/html') return;
  const prefs = new Preferences();
  let session = null;
  let automatic = true;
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
    const enabled = shouldTranslate(prefs);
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
    if (previousKey !== prefs.api?.key) clearMemory();
    if (automatic) applyAutomatic(true);
    else restartReading();
    updateUI();
  }

  const actions = {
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

  function updateUI() {
    // Reuse the same command so its position stays fixed while translating.
    const label = session ? '恢复原文' : '翻译正文';
    if (label !== toggleMenuLabel) {
      toggleMenuId = GM_registerMenuCommand(label, togglePage, toggleMenuId == null ? undefined : {id:toggleMenuId});
      toggleMenuLabel = label;
    }
    if (painting) return;
    painting = true;
    queueMicrotask(() => {
      painting = false;
      paintProgress(session);
      reportStatus(actions.status);
    });
  }

  const togglePage = () => {
    automatic = false;
    setPage(!session);
  };
  document.addEventListener('keydown', e => {
    if (!e.isTrusted || e.isComposing || e.repeat || e.defaultPrevented || e.target.closest?.('[data-duidu-ui]')) return;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !['KeyS', 'KeyQ'].includes(e.code)) return;
    if (e.target.isContentEditable || e.target.closest?.('input,textarea,select,[role="textbox"]')) return;
    e.preventDefault();
    if (e.code === 'KeyS') togglePage();
    else {
      const hovered = document.querySelectorAll(':hover');
      const el = hovered[hovered.length - 1];
      toggleParagraph(el?.closest('[data-duidu-text]')?.parentElement || el);
    }
  }, true);

  new MutationObserver(recheckLanguage).observe(document.documentElement, {attributeFilter:['lang']});
  watchCache(syncSettings);
  applyAutomatic();
  updateUI();
  GM_registerMenuCommand('打开设置', () => {
    prefs.excludedDomains = readDomains();
    if (automatic) applyAutomatic();
    openSettings(prefs, actions);
  });
}

start();

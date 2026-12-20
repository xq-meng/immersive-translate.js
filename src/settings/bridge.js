import {fonts, languages, sourceLanguages, styles} from '../options.js';
import {endpoint} from '../translation/endpoint.js';
import {probe as testConnection} from '../translation/openai.js';
import {cacheOptions, changeCache} from '../translation/cache.js';
import settingsCSS from './settings.css';

const settingsTabs = new Set();

export function syncSettings() {
  for (const tab of settingsTabs) tab.sync();
}

export function reportStatus(getStatus) {
  if (!settingsTabs.size) return;
  const status = getStatus();
  for (const tab of settingsTabs) tab.send('status', status);
}

// The tab contains only the local view code. Keep stored keys and GM calls in
// the userscript, and give every new tab its own unguessable channel.
export function openSettings(prefs, actions) {
  const name = 'immersive-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
  const channel = new BroadcastChannel(name);
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>设置 · 沉浸式翻译</title><style>${settingsCSS}</style>
    <body><script data-channel="${name}">${SETTINGS_JS}</script></body></html>`;
  const url = URL.createObjectURL(new Blob([html], {type:'text/html;charset=utf-8'}));
  const tab = GM_openInTab(url, {active:true, insert:true, setParent:true});
  let probe, savedApi, ready = false, revision = 0;
  const connection = {send, sync};
  settingsTabs.add(connection);

  function send(type, data) {
    if (ready) channel.postMessage({type, data});
  }
  function sync(resetService = false, force = false) {
    if (!ready) return;
    if (resetService) { savedApi = GM_getValue('api', null); revision++; }
    const {style, font, target, minParagraphWords, siteAuto, defaultTranslate,
      pageLanguage, excludedLanguages, excludedDomains, blockedBy} = prefs;
    send('preferences', {
      style, font, target, minParagraphWords, siteAuto, defaultTranslate, pageLanguage, excludedLanguages:[...excludedLanguages],
      excludedDomains:[...excludedDomains], blockedBy, cache:cacheOptions(),
      resetService, force, revision, enabled:!!prefs.activeApi && !!savedApi,
      saved:savedApi && {base:savedApi.base, model:savedApi.model, hasKey:!!savedApi.key},
    });
  }
  function dispose() {
    if (!settingsTabs.delete(connection)) return;
    ready = false;
    probe?.abort();
    channel.close();
    URL.revokeObjectURL(url);
    window.removeEventListener('pagehide', close);
  }
  function close() {
    dispose();
    if (!tab.closed) tab.close();
  }
  tab.onclose = dispose;
  window.addEventListener('pagehide', close, {once:true});

  function draft(data) {
    const current = GM_getValue('api', null);
    if (data.revision !== revision || current?.key !== savedApi?.key || current?.base !== savedApi?.base || current?.model !== savedApi?.model)
      throw new Error('配置已在其他页面更新，请重新打开设置');
    const dest = endpoint(data.base);
    const key = data.key ?? savedApi?.key ?? '';
    if (key && dest !== (data.key == null ? endpoint(savedApi.base) : data.keyEndpoint))
      throw new Error('接口已改变，请重新填入或清除密钥');
    if (!data.model) throw new Error('请填写模型名称');
    return {base:data.base, model:data.model, key};
  }

  channel.onmessage = async ({data:{type, data}}) => {
    if (type === 'ready' && !ready) {
      ready = true;
      URL.revokeObjectURL(url);
      send('init', {host:location.host, languages, sourceLanguages, styles, fonts});
      sync(true);
      send('status', actions.status());
      return;
    }
    if (type === 'close') return close();
    if (type === 'detach') return dispose();
    if (type === 'retry') return actions.retry();
    if (['cacheEnabled', 'cacheDays', 'clearCache'].includes(type)) {
      try {
        if (!changeCache(type, data)) throw new Error();
        send('cacheResult', {message:type === 'clearCache' ? '已清空所有网站的翻译缓存。' : ''});
      } catch {
        send('cacheResult', {error:'缓存操作失败，请检查油猴存储后重试。'});
      }
      syncSettings();
      return;
    }
    if (type === 'cancel') return probe?.abort();
    if (type === 'probe') {
      probe?.abort();
      const controller = probe = new AbortController();
      try {
        await testConnection(draft(data), prefs.target, controller.signal);
        if (!controller.signal.aborted) send('result', {message:'连接成功，已收到模型回复'});
      } catch (error) {
        if (!controller.signal.aborted) send('result', {error:error.message});
      } finally {
        if (probe === controller) probe = null;
      }
      return;
    }

    if (type === 'exclude' || type === 'include') {
      if (!prefs.setLanguageExcluded(data, type === 'exclude')) return;
      actions.automation(type === 'include' && data === prefs.pageLanguage);
    } else if (type === 'excludeDomain' || type === 'includeDomain') {
      const wasBlocked = prefs.blockedBy;
      send('domainResult', prefs.setDomainExcluded(data, type === 'excludeDomain'));
      actions.automation(wasBlocked && !prefs.blockedBy);
    } else if (type === 'provider' && ['google','openai'].includes(data)) {
      actions.switchProvider(data);
    } else if (type === 'save') {
      try { actions.switchProvider('openai', draft(data)); }
      catch (error) { return send('result', {error:error.message}); }
    } else if (prefs.set(type, data)) {
      actions.changed(type);
    } else return;

    const reset = type === 'save' || type === 'provider';
    for (const item of settingsTabs) item.sync(reset, item === connection);
    if (type === 'save') send('result', {message:'已保存并启用 OpenAI 兼容服务'});
  };
}

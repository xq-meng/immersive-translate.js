import {make, card, icon} from './dom.js';
import {automationPanel} from './automation.js';
import {readingPanel} from './reading.js';
import {servicePanel} from './service.js';
import {cachePanel} from './cache.js';

// This function runs in the new tab, without access to the reader's DOM or GM APIs.
function settingsView(name) {
  const channel = new BroadcastChannel(name);
  const send = (type, data) => channel.postMessage({type, data});
  const closing = () => send('close');
  window.addEventListener('pagehide', () => send('detach'), {once:true});
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closing(); });

  const ui = make(document.body, 'div', 'ui');
  ui.lang = 'zh-CN';
  ui.translate = false;
  const banner = make(make(ui, 'header'), 'div', 'wrap');
  const brand = make(banner, 'div', 'brand');
  icon(make(brand, 'span', 'mark'), 'M8 2.5v3M2 5.5h12M12 6c-1.2 5-4.9 9-9.3 10.8M4.7 9c1 2.6 3.2 4.9 5.4 6M12 21l4.8-12 4.8 12m-7.8-4.2h6', 24);
  brand.append('沉浸式翻译');
  make(brand, 'small', '', 'Immersive Translate');
  const close = make(banner, 'button', 'close');
  icon(close, 'M20 12H4m7-7-7 7 7 7', 17);
  close.append('返回网页');
  close.onclick = closing;
  const content = make(ui, 'main', 'wrap');
  const heading = make(content, 'div', 'row heading');
  make(heading, 'h1', '', '翻译设置');
  const columns = make(content, 'div', 'columns');
  const left = make(columns, 'div', 'stack');
  const right = make(columns, 'div', 'stack');
  const automation = automationPanel(right, send);
  const service = servicePanel(left, send, automation.disableSiteMode);
  const reading = readingPanel(left, send);
  const cache = cachePanel(left, send);

  const keys = card(right, '快捷键', 'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2M6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8');
  for (const [label, key] of [['翻译正文 / 恢复原文','S'], ['切换指针所在段落','Q']]) {
    const row = make(keys, 'div', 'row');
    make(row, 'span', '', label);
    const combo = make(row, 'div', 'keys');
    make(combo, 'kbd', '', /Mac/.test(navigator.platform) ? 'Option' : 'Alt');
    make(combo, 'kbd', '', key);
  }

  channel.onmessage = ({data:{type, data}}) => {
    switch (type) {
      case 'init':
        reading.init(data);
        automation.init(data);
        break;
      case 'preferences':
        reading.update(data);
        cache.update(data.cache);
        automation.update(data);
        service.update(data);
        break;
      case 'domainResult': automation.domainResult(data); break;
      case 'cacheResult': cache.result(data); break;
      case 'result': service.result(data); break;
      case 'status': automation.setStatus(data); break;
    }
  };
  send('ready');
}

settingsView(document.currentScript.dataset.channel);

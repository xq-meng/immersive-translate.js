// ==UserScript==
// @name         对读 · 网页双语翻译
// @namespace    urn:duidu:userscript
// @version      0.1.0
// @description  在原文下方显示译文，按需翻译动态网页。Alt+S 切换整页，Alt+Q 切换当前段落。
// @homepageURL  https://github.com/xq-meng/immersive-translate.js
// @updateURL    https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js
// @downloadURL  https://raw.githubusercontent.com/xq-meng/immersive-translate.js/main/duidu.user.js
// @match        https://*/*
// @match        http://*/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      translate.googleapis.com
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self || !document.body || document.contentType !== 'text/html') return;

  const languages = {
    'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English', ja: '日本語',
    ko: '한국어', fr: 'Français', de: 'Deutsch', es: 'Español',
  };
  const styles = { line: '竖线', tint: '浅底', plain: '简洁' };
  const siteKey = 'auto:' + location.origin;
  let target = GM_getValue('target', 'zh-CN');
  let style = GM_getValue('style', 'line');
  let auto = GM_getValue(siteKey, false);
  let showButton = GM_getValue('button', true);

  // Read only inline content owned by the current block. Nested blocks get their own turn.
  const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,dt,dd,blockquote,figcaption,caption,td,th,summary,div,section,article,main,body';
  const OWN = '[data-duidu-ui],[data-duidu-text]';
  const LITERAL = 'code,kbd,samp,math,.katex,.MathJax,mjx-container';
  const SKIP = [
    OWN, 'script,style,template,noscript,pre,svg,canvas,iframe,video,audio',
    'form,button,input,select,textarea,label,nav,footer,menu,dialog',
    '[hidden],[inert],[aria-hidden="true"],[translate="no"],.notranslate,.sr-only,.visually-hidden',
    '[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
    '[role="button"],[role="navigation"],[role="menu"],[role="toolbar"]',
  ].join(',');
  const EXCLUDED = SKIP + ',' + LITERAL;
  const boundary = BLOCK + ',ul,ol,dl,table,figure,aside,header,footer,nav,hr,pre,details,form';
  const PROSE = 'article,[role="article"],.markdown-body';

  function visible(el) {
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const css = getComputedStyle(el);
    return css.display !== 'none' && css.visibility === 'visible' && css.opacity !== '0';
  }

  function needsTranslation(text) {
    const letters = text.match(/\p{L}/gu)?.length || 0;
    if (letters < 2 || /^(?:https?:\/\/|www\.)\S+$/i.test(text)) return false;
    if (target.startsWith('zh') && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)) {
      const han = text.match(/\p{Script=Han}/gu)?.length || 0;
      if (han && han / letters >= 0.35) return false;
    }
    return true;
  }

  function readBlock(el, manual = false) {
    if (!el.isConnected || el.closest(EXCLUDED) || !visible(el)) return [];
    const outsideArticle = !manual && !el.closest(PROSE);
    const generic = outsideArticle && el.matches('div,li,td,th,section,main,body');
    if (outsideArticle && el.closest('header,aside,[role="banner"],[role="complementary"]') && !el.matches('p,h1')) return [];
    if (generic) {
      const css = getComputedStyle(el);
      if (css.display.includes('grid') || (css.display.includes('flex') && css.flexDirection.startsWith('row'))) return [];
    }
    const parts = [];
    let raw = '', literals = [], end, hasProse = false;
    function read(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        raw += node.data;
        if (generic && /\p{L}/u.test(node.data) && !node.parentElement.closest('a')) hasProse = true;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.matches(SKIP + ',' + boundary)) return;
        if (node.tagName === 'BR') { raw += '\n'; return; }
        if (!visible(node) && getComputedStyle(node).display !== 'contents') return;
        if (node.matches(LITERAL)) {
          const value = (node.innerText || node.textContent).trim();
          if (value) raw += '⟦' + literals.push(value) + '⟧';
        } else {
          node.childNodes.forEach(read);
        }
      }
    }
    function finish() {
      const text = raw.replace(/\s+/g, ' ').trim();
      // Avoid file names, badges and navigation links outside article text.
      const label = generic && text.length < 40 && (!hasProse || /^[\w./-]+$/.test(text));
      if (!label && needsTranslation(text)) parts.push({ text, end, literals });
      raw = '';
      literals = [];
      hasProse = false;
    }
    for (const node of el.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(OWN)) continue;
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(boundary)) {
        finish();
      } else {
        read(node);
        if (node.nodeType !== Node.COMMENT_NODE) end = node;
      }
    }
    finish();
    return parts;
  }

  // Bound the request size, preferring sentence and word boundaries over hard splits.
  function chunks(text) {
    const result = [];
    while (text.length > 1800) {
      const head = text.slice(0, 1800);
      const breaks = [...head.matchAll(/[。！？]|[.!?]\s+|\s+/gu)];
      const last = breaks.findLast(m => m.index > 900 && /[。！？.!?]/u.test(m[0])) || breaks.at(-1);
      let cut = last && last.index > 900 ? last.index + last[0].length : 1800;
      if (/[\uD800-\uDBFF]/.test(text[cut - 1])) cut--;
      if (head.lastIndexOf('⟦', cut - 1) > head.lastIndexOf('⟧', cut - 1)) {
        const start = head.lastIndexOf('⟦', cut - 1);
        if (start > cut - 10) cut = start;
      }
      result.push(text.slice(0, cut).trim());
      text = text.slice(cut).trimStart();
    }
    if (text) result.push(text);
    return result;
  }

  // A page-local cache only. Concurrent copies of a sentence share one request.
  const cache = new Map();
  const pending = new Map();
  let paused = '';
  let nextRequest = 0;

  function request(text, lang, signal) {
    let timer, abort;
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      let handle;
      abort = () => {
        reject(signal.reason);
        handle?.abort();
      };
      function fail(message) {
        reject(new Error(message));
      }
      // Some managers ignore the native timeout for anonymous requests.
      timer = setTimeout(() => {
        fail('翻译超时');
        handle?.abort();
      }, 15000);
      signal.addEventListener('abort', abort, { once: true });
      handle = GM_xmlhttpRequest({
        method: 'POST',
        url: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=' + encodeURIComponent(lang),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        anonymous: true,
        timeout: 15000,
        data: new URLSearchParams({ q: text }).toString(),
        onerror: () => fail('请检查网络或油猴的连接权限'),
        ontimeout: () => fail('翻译超时'),
        onabort: () => fail('翻译已取消'),
        onload(response) {
          if (signal.aborted) return;
          if (response.status === 429 || response.status === 403) {
            paused = response.status === 429 ? '请求过多，请稍后重试' : '翻译请求被拒绝';
            return fail(paused);
          }
          if (response.status !== 200) return fail('翻译服务返回 ' + response.status);
          try {
            const rows = JSON.parse(response.responseText)[0];
            const value = rows.map(row => typeof row?.[0] === 'string' ? row[0] : '').join('').trim();
            if (!value) return fail('未收到有效译文');
            resolve(value);
          } catch {
            fail('无法解析翻译结果');
          }
        },
      });
    }).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    });
  }

  function translate(text, signal) {
    const lang = target;
    const key = lang + '\n' + text;
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    if (pending.has(key)) return pending.get(key);
    const job = (async () => {
      const results = [];
      for (const chunk of chunks(text)) {
        if (paused) throw new Error(paused);
        const start = Math.max(Date.now(), nextRequest);
        nextRequest = start + 250;
        if (start > Date.now()) await new Promise(done => setTimeout(done, start - Date.now()));
        signal.throwIfAborted();
        if (paused) throw new Error(paused);
        results.push(await request(chunk, lang, signal));
      }
      const value = results.join(lang.startsWith('zh') || lang === 'ja' ? '' : ' ');
      if (cache.size >= 400) cache.delete(cache.keys().next().value);
      cache.set(key, value);
      return value;
    })().finally(() => {
      if (pending.get(key) === job) pending.delete(key);
    });
    pending.set(key, job);
    return job;
  }

  function styleText(node) {
    const line = style === 'line', tint = style === 'tint';
    const heading = node.parentElement?.matches('h1,h2,h3,h4,h5,h6');
    node.style.cssText = [
      'display:block!important', 'margin:.38em 0 .16em', 'font:inherit',
      heading ? 'font-size:clamp(16px,.78em,26px);font-weight:500' : 'font-size:.96em',
      'line-height:1.65', 'color:inherit', 'opacity:.88', 'white-space:normal',
      'overflow-wrap:anywhere', 'text-transform:none', 'letter-spacing:normal',
      line ? 'border-inline-start:2px solid #3eb29b;padding-inline-start:.72em' : '',
      tint ? 'padding:.25em .6em;background:rgba(54,175,150,.12);border-radius:.35em' : '',
    ].join(';');
  }

  function render(part, value) {
    if (value === part.text) return null;
    const node = document.createElement('span');
    node.dataset.duiduText = '';
    node.translate = false;
    node.lang = target;
    node.dir = 'auto';
    node.textContent = value.replace(/⟦\s*(\d+)\s*⟧/g, (match, id) => part.literals[id - 1] ?? match);
    part.end.after(node);
    styleText(node);
    return node;
  }

  function unchanged(a, b) {
    return a.length === b.length && a.every((p, i) =>
      p.end === b[i].end && p.text === b[i].text &&
      p.literals.length === b[i].literals.length && p.literals.every((v, j) => v === b[i].literals[j]));
  }

  let session = null;

  // Each activation owns its observers, queue and cancellation signal.
  class Reading {
    constructor(full) {
      this.full = full;
      this.controller = new AbortController();
      this.near = new Set();
      this.exceptions = new Set();
      this.records = new Map();
      this.queue = new Set();
      this.running = 0;
      this.dirty = new Set();
      this.roots = new Set();
      this.viewport = new IntersectionObserver(entries => {
        if (session !== this) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.near.add(entry.target);
            this.refresh(entry.target);
          } else {
            this.near.delete(entry.target);
          }
        }
      }, { rootMargin: '240px 0px' });
      this.changes = new MutationObserver(list => this.changed(list));
      this.changes.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['hidden', 'open', 'aria-hidden', 'translate', 'contenteditable'],
      });
      if (full) this.scan(document.body);
    }

    scan(root) {
      if (!root.isConnected || root.closest(EXCLUDED)) return;
      if (root.matches(BLOCK)) this.viewport.observe(root);
      for (const el of root.querySelectorAll(BLOCK)) this.viewport.observe(el);
    }

    changed(list) {
      for (const m of list) {
        const el = m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement;
        if (!el || el.closest(OWN)) continue;
        if (m.type === 'childList') {
          const nodes = [...m.addedNodes, ...m.removedNodes];
          if (nodes.every(n => n.nodeType === 1 && n.matches(OWN))) continue;
          for (const n of m.removedNodes) {
            if (n.nodeType !== 1 || n.isConnected || !this.full) continue;
            this.viewport.unobserve(n);
            for (const child of n.querySelectorAll(BLOCK)) this.viewport.unobserve(child);
          }
          for (const n of m.addedNodes) {
            if (n.nodeType === 1) this.roots.add(n);
          }
        }
        if (m.type === 'attributes') this.roots.add(el);
        const block = el.closest(BLOCK);
        if (block) this.dirty.add(block);
      }
      if (this.timer || (!this.roots.size && !this.dirty.size)) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        for (const el of this.records.keys()) if (!el.isConnected) this.forget(el);
        for (const set of [this.near, this.exceptions]) {
          for (const el of set) if (!el.isConnected) set.delete(el);
        }
        for (const root of this.roots) {
          if (this.full) this.scan(root);
          for (const el of this.full ? this.near : this.exceptions) if (root.contains(el)) this.dirty.add(el);
        }
        for (const el of this.dirty) this.refresh(el);
        this.dirty.clear();
        this.roots.clear();
        updateUI();
      }, 180);
    }

    forget(el) {
      const record = this.records.get(el);
      if (!record) return;
      this.queue.delete(record);
      this.records.delete(el);
      for (const node of record.nodes) node.remove();
    }

    wanted(el) {
      return el.isConnected && (this.full ? this.near.has(el) && !this.exceptions.has(el) : this.exceptions.has(el));
    }

    refresh(el) {
      const old = this.records.get(el);
      if (!this.wanted(el)) {
        if (old) this.forget(el);
        return;
      }
      const parts = readBlock(el, !this.full);
      if (old && unchanged(old.parts, parts) && old.nodes.every(n => n.isConnected)) return;
      this.forget(el);
      if (!parts.length) return;
      const record = { el, parts, nodes: [], state: 'queued' };
      this.records.set(el, record);
      this.queue.add(record);
      this.pump();
    }

    pump() {
      while (session === this && this.running < 3 && this.queue.size) {
        const record = this.queue.values().next().value;
        this.queue.delete(record);
        if (!this.wanted(record.el)) {
          this.forget(record.el);
          continue;
        }
        this.running++;
        this.run(record).finally(() => {
          this.running--;
          if (session === this) {
            this.pump();
            updateUI();
          }
        });
      }
      updateUI();
    }

    async run(record) {
      const { el, parts } = record;
      const current = () => session === this && this.records.get(el) === record && el.isConnected;
      try {
        const values = [];
        for (const part of parts) {
          if (!current() || !unchanged(parts, readBlock(el, !this.full))) {
            if (current()) this.refresh(el);
            return;
          }
          values.push(await translate(part.text, this.controller.signal));
        }
        if (!current()) return;
        if (!unchanged(parts, readBlock(el, !this.full))) return this.refresh(el);
        parts.forEach((part, i) => {
          const node = render(part, values[i]);
          if (node) record.nodes.push(node);
        });
        record.state = 'done';
      } catch (error) {
        if (!current()) return;
        record.state = 'error';
        record.error = error.message;
      }
    }

    retry() {
      paused = '';
      for (const record of this.records.values()) {
        if (record.state === 'error') {
          record.state = 'queued';
          this.queue.add(record);
        }
      }
      this.pump();
    }

    stop() {
      this.changes.disconnect();
      this.viewport.disconnect();
      clearTimeout(this.timer);
      this.controller.abort();
      pending.clear();
      nextRequest = 0;
      paused = '';
      for (const el of this.records.keys()) this.forget(el);
    }
  }

  function setPage(enabled) {
    session?.stop();
    session = enabled ? new Reading(true) : null;
    updateUI();
  }

  function toggleParagraph(element) {
    if (!element || element.closest(EXCLUDED)) return;
    const el = element.closest(BLOCK);
    if (!el || !readBlock(el, !session?.full).length) return;
    if (!session) session = new Reading(false);
    const { exceptions, full } = session;
    if (exceptions.has(el)) exceptions.delete(el);
    else exceptions.add(el);
    if (full) session.near.add(el);
    session.refresh(el);
    if (!full && !exceptions.size) setPage(false);
    updateUI();
  }

  // Keep page styles out of the controls. Only translation spans enter the body.
  const host = document.createElement('div');
  host.dataset.duiduUi = '';
  host.translate = false;
  host.style.cssText = 'all:initial!important;position:fixed!important;bottom:10vh!important;right:16px!important;z-index:2147483647!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  function make(parent, tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    parent.append(el);
    return el;
  }

  make(shadow, 'style', '', `
    * {box-sizing:border-box}
    [hidden] {display:none!important}
    .ui {
      --ink:#172e30; --soft:#607578; --muted:#edf3f2; --border:#dfe9e6; --bg:#fff;
      --accent:#087b68; --brand:#086d5d; --ring:#18a58a;
      font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
      color:var(--ink); direction:ltr; text-align:left; letter-spacing:normal;
    }
    @media(prefers-color-scheme:dark) {
      .ui {color-scheme:dark;--bg:#182424;--ink:#eff7f5;--soft:#abc2bf;--muted:#233535;--border:#324544;--accent:#5ce1be}
    }
    button,select {font:inherit;color:inherit;border:0;cursor:pointer;background:none;padding:0}
    button:focus-visible,select:focus-visible,input:focus-visible {outline:2px solid var(--ring);outline-offset:3px}
    button:hover {filter:brightness(1.09)}
    button:active {transform:scale(.98)}
    .trigger {
      position:relative;display:grid;place-items:center;color:white;background:var(--brand);
      width:44px;height:44px;border-radius:15px;border:1px solid #ffffff40;
      box-shadow:0 3px 10px #07392f29,0 1px 3px #09252020;
    }
    .trigger[data-state]::after {
      content:"";position:absolute;right:-2px;top:-2px;border:2px solid var(--bg);border-radius:50%;
      width:10px;height:10px;background:#46d8ab
    }
    .trigger[data-state=busy]::after {background:#f5c466}
    .trigger[data-state=error]::after {background:#ff7757}
    .panel {
      position:absolute;right:0;bottom:54px;width:min(298px,calc(100vw - 32px));
      max-height:calc(90vh - 68px);overflow:auto;padding:17px 18px;
      background:var(--bg);border:1px solid var(--border);border-radius:18px;
      box-shadow:0 12px 42px #142e3026,0 2px 6px #142e3014;
    }
    .row {display:flex;align-items:center;justify-content:space-between;gap:8px}
    .title {font-weight:700;font-size:18px;letter-spacing:.04em}
    .close {font:22px/1 Arial;width:26px;height:26px;color:var(--soft);border-radius:7px}
    .close:hover {background:var(--muted)}
    .langs {background:var(--muted);border-radius:10px;padding:9px 12px;margin:15px 0 10px}
    .langs select {font-weight:600;max-width:47%}
    .langs option {background:var(--bg)}
    .langs span:nth-child(2) {color:var(--soft);font-size:17px;line-height:1}
    .action,.failure {width:100%;background:var(--brand);color:#fff;padding:11px 13px;border-radius:10px;font-weight:600}
    .key {font:12px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:.03em}
    .action .key {opacity:.84}
    .hint,.status,.failure,.notice {font-size:12px;color:var(--soft)}
    .hint {padding:10px 1px 13px;border-bottom:1px solid var(--border)}
    .status {margin-left:auto}
    .failure {margin-top:9px;color:var(--ink);background:var(--muted);font-weight:400}
    .modes {margin:15px 0}
    .choices {padding:3px;border-radius:9px;background:var(--muted);display:flex}
    .choices button {padding:4px 10px;border-radius:7px;color:var(--soft);font-size:13px}
    .choices button[aria-pressed=true] {background:var(--bg);color:var(--accent);font-weight:600;box-shadow:0 1px 3px #09252018}
    label,.switch {cursor:pointer}
    .switch {appearance:none;margin:0;width:34px;height:20px;border-radius:16px;background:#9aa9aa;padding:3px}
    .switch::after {content:"";display:block;width:14px;height:14px;border-radius:50%;background:white}
    .switch:checked {background:var(--brand)}
    .switch:checked::after {transform:translateX(14px)}
    .notice {margin-top:14px;line-height:1.6}
  `);
  const ui = make(shadow, 'div', 'ui');
  ui.lang = 'zh-CN';
  const trigger = make(ui, 'button', 'trigger');
  trigger.setAttribute('aria-label', '对读 · 网页双语翻译');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('width', '26');
  icon.setAttribute('height', '26');
  icon.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('d', 'M8 2.5v3M2 5.5h12M12 6c-1.2 5-4.9 9-9.3 10.8M4.7 9c1 2.6 3.2 4.9 5.4 6M12 21l4.8-12 4.8 12m-7.8-4.2h6');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  icon.append(path);
  trigger.append(icon);
  const panel = make(ui, 'section', 'panel');
  panel.setAttribute('aria-label', '对读设置');
  const header = make(panel, 'div', 'row');
  make(header, 'span', 'title', '对读');
  const status = make(header, 'span', 'status');
  status.setAttribute('role', 'status');
  const close = make(header, 'button', 'close', '×');
  close.setAttribute('aria-label', '关闭面板');
  const langs = make(panel, 'div', 'row langs');
  make(langs, 'span', '', '自动检测');
  make(langs, 'span', '', '→');
  const select = make(langs, 'select', '');
  select.setAttribute('aria-label', '目标语言');
  for (const [key, name] of Object.entries(languages)) make(select, 'option', '', name).value = key;
  select.value = target;
  const modifier = /Mac/.test(navigator.platform) ? '⌥' : 'Alt +';
  const action = make(panel, 'button', 'row action');
  const actionText = make(action, 'span', '');
  make(action, 'span', 'key', modifier + ' S');
  const failure = make(panel, 'button', 'failure');
  const hint = make(panel, 'div', 'row hint');
  make(hint, 'span', '', '切换鼠标所在段落');
  make(hint, 'span', 'key', modifier + ' Q');
  const modes = make(panel, 'div', 'row modes');
  make(modes, 'span', '', '译文样式');
  const choices = make(modes, 'div', 'choices');
  for (const [key, name] of Object.entries(styles)) {
    const btn = make(choices, 'button', '', name);
    btn.dataset.style = key;
    btn.onclick = () => {
      style = key;
      GM_setValue('style', style);
      if (session) for (const r of session.records.values()) r.nodes.forEach(styleText);
      updateUI();
    };
  }
  const site = make(panel, 'label', 'row');
  site.title = location.origin;
  make(site, 'span', '', '在此网站自动翻译');
  const checkbox = make(site, 'input', 'switch');
  checkbox.type = 'checkbox';
  checkbox.checked = auto;
  make(panel, 'div', 'notice', '开启后，待译文字将发送至 Google 翻译。请避免翻译含敏感信息的页面。');

  function openPanel(open) {
    panel.hidden = !open;
    host.hidden = !showButton && !open;
    host.style.setProperty('display', host.hidden ? 'none' : 'block', 'important');
    trigger.setAttribute('aria-expanded', String(open));
  }

  let frame;
  function updateUI() {
    if (!frame) frame = requestAnimationFrame(paintUI);
  }

  function paintUI() {
    frame = null;
    let done = 0, queued = 0, errors = 0, lastError;
    if (session) for (const r of session.records.values()) {
      if (r.state === 'error') { errors++; lastError = r.error; }
      if (r.state === 'queued') queued++;
      if (r.state === 'done') done += r.nodes.length;
    }
    const summary = !session ? '双语阅读' : queued ? '翻译中 · 已译 ' + done + ' 段' :
      errors ? errors + ' 段失败' : done ? '已译 ' + done + ' 段' : '暂无可译内容';
    status.textContent = summary;
    trigger.title = '对读 · ' + summary + ' (' + modifier + ' S)';
    if (session) trigger.dataset.state = errors ? 'error' : queued ? 'busy' : 'active';
    else delete trigger.dataset.state;
    failure.hidden = !errors;
    failure.textContent = errors ? (paused || lastError) + ' · 点此重试' : '';
    actionText.textContent = session ? '恢复原文' : '翻译本页';
    for (const btn of choices.children) btn.setAttribute('aria-pressed', String(btn.dataset.style === style));
  }

  const togglePage = () => setPage(!session);
  trigger.onclick = () => openPanel(panel.hidden);
  close.onclick = () => openPanel(false);
  action.onclick = togglePage;
  failure.onclick = () => session?.retry();
  checkbox.onchange = () => {
    auto = checkbox.checked;
    GM_setValue(siteKey, auto);
    if (auto && !session?.full) setPage(true);
  };
  select.onchange = () => {
    target = select.value;
    GM_setValue('target', target);
    if (session?.full) setPage(true);
    else if (session) {
      const chosen = [...session.exceptions];
      setPage(false);
      chosen.forEach(toggleParagraph);
    }
  };
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !e.composedPath().includes(host)) openPanel(false);
  }, true);
  document.addEventListener('keydown', e => {
    if (!e.isTrusted || e.isComposing || e.repeat || e.defaultPrevented) return;
    if (e.key === 'Escape' && !panel.hidden) { openPanel(false); return; }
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

  GM_registerMenuCommand('翻译本页 / 恢复原文', togglePage);
  GM_registerMenuCommand('打开对读设置', () => openPanel(true));
  GM_registerMenuCommand('隐藏 / 显示悬浮按钮', () => {
    showButton = !showButton;
    GM_setValue('button', showButton);
    openPanel(false);
  });
  document.documentElement.append(host);
  openPanel(false);
  setPage(auto);
})();

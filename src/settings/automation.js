import {make, card, icon} from './dom.js';

export function automationPanel(parent, send) {
  let sourceLanguages;
  const automation = card(parent, '自动翻译', 'M13 2 4 14h7l-1 8 10-12h-8l1-8Z');
  const toggle = make(automation, 'label', 'row');
  make(toggle, 'span', '', '默认翻译');
  const defaultSwitch = make(toggle, 'input', 'switch');
  defaultSwitch.type = 'checkbox';
  defaultSwitch.onchange = () => send('defaultTranslate', defaultSwitch.checked);
  const autoHint = make(automation, 'p', 'notice');
  const exclude = make(automation, 'div', 'exclude');
  make(exclude, 'div', '', '不翻译的语言');
  const chips = make(exclude, 'div', 'chips');
  const addLanguage = make(exclude, 'select', 'addLanguage');
  addLanguage.setAttribute('aria-label', '添加不翻译的语言');
  addLanguage.onchange = () => {
    if (addLanguage.value) send('exclude', addLanguage.value);
    addLanguage.value = '';
  };
  make(exclude, 'p', 'notice', '这些语言和未标注语言的页面只支持手动翻译。');

  const websites = make(automation, 'div', 'exclude');
  const domainRow = make(websites, 'div', 'row');
  const domainLabel = make(domainRow, 'label', '', '不翻译的网站');
  const addCurrent = make(domainRow, 'button', 'link', '添加本站');
  const domains = make(websites, 'div', 'chips');
  const domainForm = make(websites, 'form', 'domainForm');
  const domainInput = make(domainForm, 'input', 'field');
  domainLabel.htmlFor = domainInput.id = 'domain';
  domainInput.placeholder = 'example.com';
  domainInput.inputMode = 'url';
  domainInput.autocapitalize = 'none';
  domainInput.autocomplete = 'off';
  domainInput.spellcheck = false;
  make(domainForm, 'button', '', '添加');
  const domainError = make(websites, 'p', 'domainError');
  domainError.setAttribute('role', 'alert');
  make(websites, 'p', 'notice', '添加后，该域名及其子域名仅支持手动翻译。');
  domainInput.oninput = () => { domainError.textContent = ''; };
  domainForm.onsubmit = event => {
    event.preventDefault();
    send('excludeDomain', domainInput.value);
  };

  const site = card(parent, '当前网站', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18');
  const origin = make(site, 'div', 'origin');
  const modeRow = make(site, 'label', 'row');
  make(modeRow, 'span', '', '翻译方式');
  const siteMode = make(modeRow, 'select', 'siteMode');
  siteMode.setAttribute('aria-label', '本站翻译方式');
  for (const [key, label] of [['default','跟随默认'], ['on','自动翻译'], ['off','仅手动翻译']]) {
    make(siteMode, 'option', '', label).value = key;
  }
  siteMode.onchange = () => send('siteAuto', siteMode.value === 'default' ? null : siteMode.value === 'on');
  const siteHint = make(site, 'p', 'notice');
  const status = make(site, 'div', 'status');
  status.setAttribute('role', 'status');
  const failure = make(site, 'button', 'failure');
  failure.onclick = () => send('retry');

  function init(data) {
    origin.textContent = data.host;
    addCurrent.onclick = () => send('excludeDomain', data.host);
    sourceLanguages = data.sourceLanguages;
  }

  function renderChips(container, values, action, labels) {
    container.replaceChildren();
    for (const key of values) {
      const label = labels ? labels[key] : key;
      const remove = make(container, 'button', '', label);
      remove.setAttribute('aria-label', '移除' + label);
      icon(remove, 'M6 6l12 12M18 6 6 18', 14);
      remove.onclick = () => send(action, key);
    }
  }

  function update(data) {
    const {enabled, defaultTranslate, siteAuto, pageLanguage, excludedLanguages} = data;
    defaultSwitch.checked = defaultTranslate;
    siteMode.value = siteAuto == null ? 'default' : siteAuto ? 'on' : 'off';
    const destination = enabled ? new URL(data.saved.base).host : 'Google 翻译';
    autoHint.textContent = '开启后，网页正文和评论会自动发送至 ' + destination + '。' +
      (enabled ? '使用 API 可能产生费用。' : '');
    const language = sourceLanguages[pageLanguage] || pageLanguage;
    if (data.blockedBy) siteHint.textContent = '已排除 ' + data.blockedBy + '，本页仅手动翻译。';
    else if (!language) siteHint.textContent = '网页未标注有效语言，本页仅手动翻译。';
    else if (excludedLanguages.includes(pageLanguage)) siteHint.textContent = '已排除' + language + '，本页仅手动翻译。';
    else siteHint.textContent = '网页语言为' + language + '，' +
      ((siteAuto ?? defaultTranslate) ? '自动翻译已开启。' : '仅手动翻译。');
    renderChips(chips, excludedLanguages, 'include', sourceLanguages);
    renderChips(domains, data.excludedDomains, 'includeDomain');
    addCurrent.hidden = !!data.blockedBy;
    addLanguage.replaceChildren();
    make(addLanguage, 'option', '', '＋ 添加语言').value = '';
    for (const [key, label] of Object.entries(sourceLanguages)) {
      if (!excludedLanguages.includes(key)) make(addLanguage, 'option', '', label).value = key;
    }
    addLanguage.disabled = addLanguage.length === 1;
  }

  function domainResult(data) {
    domainError.textContent = data.error || '';
    if (data.added === domainInput.value) domainInput.value = '';
  }

  function setStatus(data) {
    status.textContent = data.text;
    failure.hidden = !data.failure;
    failure.textContent = data.failure;
  }

  function disableSiteMode(disabled) {
    siteMode.disabled = disabled;
  }

  return {init, update, domainResult, setStatus, disableSiteMode};
}

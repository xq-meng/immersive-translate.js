import {make, card} from './dom.js';
import {endpoint} from '../translation/endpoint.js';

export function servicePanel(parent, send, disableSiteMode) {
  let saved, enabled, revision;
  let draftKey, keyEndpoint = '', dirty = false;
  const service = card(parent, '翻译服务', 'M3 6h12m4 0h2M3 18h2m4 0h12M15 4v4m-6 8v4M3 12h6m4 0h8M13 10v4');
  const edit = make(service.querySelector('h2'), 'button', 'link edit', 'API 设置');
  edit.onclick = () => showService(true);
  const tabs = make(service, 'div', 'choices engines');
  const google = make(tabs, 'button', '', 'Google 翻译');
  const openai = make(tabs, 'button', '', 'OpenAI 兼容');
  const notice = make(service, 'div', 'notice');
  const editor = make(service, 'div', 'editor');

  function field(name, placeholder) {
    const label = make(editor, 'label', '', name);
    const input = make(label, 'input', 'field');
    input.placeholder = placeholder;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    return input;
  }
  const base = field('Base URL', 'https://api.openai.com/v1');
  base.type = 'url';
  const model = field('模型名称', '填写服务商提供的模型 ID');
  const keyline = make(editor, 'div', 'row keyline');
  make(keyline, 'span', '', 'API Key');
  const keyState = make(keyline, 'span', 'keyState');
  const enterKey = make(keyline, 'button', 'link');
  const clearKey = make(keyline, 'button', 'link', '清除');
  make(editor, 'p', 'notice', '批量翻译需要模型支持严格 JSON Schema。密钥保存在油猴中。测试连接只发送一个示例句，可能产生费用。');
  const buttons = make(editor, 'div', 'buttons');
  const test = make(buttons, 'button', 'test', '测试连接');
  const save = make(buttons, 'button', 'save', '保存并启用');
  const feedback = make(editor, 'div', 'feedback');
  feedback.setAttribute('role', 'status');

  function report(message = '', error = false) {
    feedback.classList.toggle('error', error);
    feedback.textContent = message;
  }
  function cancelTest() {
    if (test.disabled) send('cancel');
    test.disabled = false;
    test.textContent = '测试连接';
    report();
  }
  function setKey(value, url = '') {
    cancelTest();
    draftKey = value;
    keyEndpoint = url;
    const present = value === undefined ? saved?.hasKey : !!value;
    keyState.textContent = present ? (value === undefined ? '已设置' : '待保存') : '未设置';
    enterKey.textContent = present ? '更换' : '填入';
    clearKey.hidden = !present;
  }
  function showService(showApi) {
    dirty = false;
    editor.hidden = !showApi;
    edit.hidden = showApi || !saved;
    google.setAttribute('aria-pressed', String(!showApi));
    openai.setAttribute('aria-pressed', String(showApi));
    base.value = saved?.base || 'https://api.openai.com/v1';
    model.value = saved?.model || '';
    setKey(undefined);
    notice.textContent = !showApi ? '无需密钥。待译文字会发送至 Google 翻译。' :
      enabled ? '正在使用 ' + saved.model + ' · ' + new URL(saved.base).host : '填写下方配置，保存后启用。';
    disableSiteMode(showApi && !enabled);
  }

  base.oninput = model.oninput = () => { dirty = true; cancelTest(); };
  clearKey.onclick = () => { dirty = true; setKey(''); };
  enterKey.onclick = () => {
    try {
      const url = endpoint(base.value.trim());
      const value = window.prompt('请确认接收密钥的地址：\n' + url + '\n\n粘贴 API Key（输入时可见）。无需填写 Bearer 前缀。');
      if (value === null) return;
      const key = value.trim().replace(/^Bearer\s+/i, '');
      if (!/^[!-~]+$/.test(key)) return report('请填写有效的 API Key', true);
      dirty = true;
      setKey(key, url);
    } catch (error) { report(error.message, true); }
  };
  const draft = () => ({base:base.value.trim(), model:model.value.trim(), key:draftKey, keyEndpoint, revision});
  test.onclick = () => {
    report();
    test.disabled = true;
    test.textContent = '测试中…';
    send('probe', draft());
  };
  save.onclick = () => {
    cancelTest();
    send('save', draft());
  };
  google.onclick = () => send('provider', 'google');
  openai.onclick = () => {
    if (!editor.hidden) return;
    if (saved) send('provider', 'openai');
    else showService(true);
  };

  function update(data) {
    enabled = data.enabled;
    if (!data.resetService) return;
    saved = data.saved;
    if (dirty && !data.force) {
      cancelTest();
      disableSiteMode(true);
      report('其他设置页已切换或更新服务，请重新打开设置后再编辑。', true);
      return;
    }
    revision = data.revision;
    showService(enabled);
  }

  function result(data) {
    test.disabled = false;
    test.textContent = '测试连接';
    report(data.error || data.message, !!data.error);
  }

  return {update, result};
}

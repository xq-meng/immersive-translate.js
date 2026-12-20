import {make, card} from './dom.js';

export function cachePanel(parent, send) {
  const panel = card(parent, '翻译缓存', 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0');
  const clear = make(panel.querySelector('h2'), 'button', 'link edit', '清空缓存');
  clear.onclick = () => send('clearCache');

  const toggle = make(panel, 'label', 'row');
  make(toggle, 'span', '', '持久化缓存');
  const enabled = make(toggle, 'input', 'switch');
  enabled.type = 'checkbox';
  enabled.onchange = () => send('cacheEnabled', enabled.checked);

  const row = make(panel, 'label', 'row');
  make(row, 'span', '', '缓存有效期');
  const field = make(row, 'span', 'minimum');
  const days = make(field, 'input', 'field');
  days.type = 'number';
  days.min = '1';
  days.max = '365';
  days.required = true;
  days.setAttribute('aria-label', '缓存有效期');
  field.append('天');
  days.onchange = () => {
    if (days.validity.valid) send('cacheDays', days.valueAsNumber);
    else days.value = days.defaultValue;
  };
  days.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) days.blur();
  };

  const hint = make(panel, 'p', 'notice');
  const feedback = make(panel, 'p', 'feedback');
  feedback.setAttribute('role', 'status');
  function update(options) {
    enabled.checked = options.enabled;
    days.disabled = !options.enabled;
    days.defaultValue = options.days;
    if (document.activeElement !== days) days.value = options.days;
    hint.textContent = !options.enabled
      ? '开启后，译文将以明文保存在油猴中，刷新或重访同一网站时可复用。关闭后保留已有缓存，可手动清空。'
      : options.available
        ? '译文以明文保存在油猴中，仅在同一网站复用。有效期为 1 至 365 天，清空会移除所有网站的缓存。'
        : '当前页面不支持持久化缓存，仅使用本页内存。';
  }
  function result({error, message}) {
    feedback.classList.toggle('error', !!error);
    feedback.textContent = error || message;
  }
  return {update, result};
}

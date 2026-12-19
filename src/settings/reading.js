import {make, card} from './dom.js';
import {styleText} from '../content/render.js';

export function readingPanel(parent, send) {
  let fonts;
  const reading = card(parent, '阅读偏好', 'M12 6C9 3 5 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-3-1-7-1-10 2v15');
  function readingSelect(label, type) {
    const row = make(reading, 'label', 'row');
    make(row, 'span', '', label);
    const select = make(row, 'select');
    select.setAttribute('aria-label', label);
    select.onchange = () => send(type, select.value);
    return select;
  }
  const languageSelect = readingSelect('目标语言', 'target');
  const fontSelect = readingSelect('译文字体', 'font');
  const modes = make(reading, 'div', 'row modes');
  make(modes, 'span', '', '译文样式');
  const choices = make(modes, 'div', 'choices');
  const lengthRow = make(reading, 'label', 'row');
  make(lengthRow, 'span', '', '最短段落长度');
  const minimum = make(lengthRow, 'span', 'minimum');
  const lengthInput = make(minimum, 'input', 'field');
  lengthInput.type = 'number';
  lengthInput.min = '0';
  lengthInput.step = '1';
  lengthInput.required = true;
  lengthInput.setAttribute('aria-label', '最短段落长度');
  minimum.append('个单词');
  const lengthHint = make(reading, 'p', 'notice', '跳过少于指定词数的段落。填 0 可关闭限制，单段翻译不受影响。');
  lengthHint.id = 'length-hint';
  lengthInput.setAttribute('aria-describedby', lengthHint.id);
  lengthInput.onchange = () => {
    const value = lengthInput.valueAsNumber;
    if (lengthInput.validity.valid && Number.isSafeInteger(value)) send('minParagraphWords', value);
    else lengthInput.value = lengthInput.defaultValue;
  };
  lengthInput.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) lengthInput.blur();
  };
  const sample = make(reading, 'div', 'sample');
  const original = make(sample, 'p');
  const preview = make(sample, 'span');
  const fontHint = make(reading, 'p', 'notice', '未安装所选字体时，浏览器会使用替代字体。');
  fontHint.hidden = true;
  const examples = {
    'zh-CN':'阅读让我们看见更广阔的世界。', 'zh-TW':'閱讀讓我們看見更廣闊的世界。',
    en:'Reading opens up a wider world.', ja:'読書は私たちの世界を広げてくれます。',
    ko:'독서는 더 넓은 세상을 보여 줍니다.', fr:'La lecture nous ouvre à un monde plus vaste.',
    de:'Lesen erweitert unseren Horizont.', es:'La lectura nos abre un mundo más amplio.',
  };

  function init(data) {
    for (const [key, name] of Object.entries(data.languages)) make(languageSelect, 'option', '', name).value = key;
    fonts = data.fonts;
    for (const [key, {name, family}] of Object.entries(fonts)) {
      const option = make(fontSelect, 'option', '', name);
      option.value = key;
      option.style.fontFamily = family;
    }
    for (const [key, name] of Object.entries(data.styles)) {
      const btn = make(choices, 'button', '', name);
      btn.dataset.style = key;
      btn.onclick = () => send('style', key);
    }
  }

  function update(data) {
    const {style, font, target} = data;
    lengthInput.defaultValue = data.minParagraphWords;
    if (document.activeElement !== lengthInput) lengthInput.value = data.minParagraphWords;
    languageSelect.value = target;
    fontSelect.value = font;
    fontHint.hidden = font === 'inherit';
    for (const btn of choices.children) btn.setAttribute('aria-pressed', String(btn.dataset.style === style));
    original.textContent = examples[target === 'en' ? 'zh-CN' : 'en'];
    preview.textContent = examples[target];
    preview.lang = target;
    styleText(preview, style, fonts[font].family);
  }

  return {init, update};
}

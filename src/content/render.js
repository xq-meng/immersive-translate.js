import {fonts} from '../options.js';

export function styleText(node, mode, family) {
  const line = mode === 'line', tint = mode === 'tint';
  const heading = node.parentElement?.matches('h1,h2,h3,h4,h5,h6');
  node.style.cssText = [
    'display:block!important', 'margin:.38em 0 .16em', 'font:inherit',
    heading ? 'font-size:clamp(16px,.78em,26px);font-weight:500' : 'font-size:.96em',
    'line-height:1.65', 'color:inherit', 'opacity:.88', 'white-space:normal',
    'overflow-wrap:anywhere', 'text-transform:none', 'letter-spacing:normal',
    line ? 'border-inline-start:2px solid #3eb29b;padding-inline-start:.72em' : '',
    tint ? 'padding:.25em .6em;background:rgba(54,175,150,.12);border-radius:.35em' : '',
  ].join(';');
  node.style.setProperty('font-family', family, 'important');
}

export function styleTranslation(node, {style, font}) {
  styleText(node, style, fonts[font].family);
}

export function render(part, value, prefs) {
  if (value === part.text) return null;
  const node = document.createElement('span');
  node.dataset.duiduText = '';
  node.translate = false;
  node.lang = prefs.target;
  node.dir = 'auto';
  node.textContent = value.replace(/⟦\s*(\d+)\s*⟧/g, (match, id) => part.literals[id - 1] ?? match);
  part.end.after(node);
  styleTranslation(node, prefs);
  return node;
}

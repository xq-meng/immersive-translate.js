import {post, TranslationError} from './request.js';

const marker = /⟦P\d+⟧/;
export function googleResults(value, count) {
  const items = value.split(/\s*⟦P(\d+)⟧\s*/);
  if (items.length !== count * 2 - 1) return [];
  for (let i = 1; i < count; i++) if (+items[2*i - 1] !== i) return [];
  return items.filter((_,i) => i % 2 === 0);
}

export function googlePayload(text, lang) {
  return {
    url: 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&dt=t&tl=' + encodeURIComponent(lang),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    data: new URLSearchParams({ q: text }).toString(),
  };
}

// A broken separator makes the whole response ambiguous. Remember this
// for the lifetime of the page, including later reading sessions.
let supportsBatches = true;

export const google = {
  id: 'google',
  limit: 1800,
  overhead: 8,
  single: text => !supportsBatches || marker.test(text),

  async translate(texts, {lang, signal, mark, accept}) {
    const input = texts.map((text, i) => i ? '\n⟦P' + i + '⟧\n' + text : text).join('');
    const result = await post(googlePayload(input, lang), {
      signal, timeout:15000, onSent:() => mark('sent'),
      decode(data) {
        const value = JSON.parse(data)[0].map(row => typeof row?.[0] === 'string' ? row[0] : '').join('').trim();
        if (!value) throw new TranslationError('未收到有效译文');
        return value;
      },
    });
    if (texts.length === 1) return accept(1, result);
    const items = googleResults(result, texts.length);
    if (!items.length) supportsBatches = false;
    items.forEach((text, i) => accept(i + 1, text));
  },
};

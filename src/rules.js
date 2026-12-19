// Only the document's explicit language can start automatic translation.
export function normalizeLanguage(tag) {
  tag = tag.trim().replaceAll('_', '-').toLowerCase();
  if (!tag) return '';
  if (tag === 'zh-cht') return 'zh-TW';
  if (tag === 'zh-chs') return 'zh-CN';
  let locale;
  try { locale = new Intl.Locale(tag); }
  catch { return ''; }
  const {language, script, region} = locale;
  if (!/^[a-z]{2,3}$/.test(language) || ['und','mul','zxx','unk'].includes(language)) return '';
  if (language === 'zh' || language === 'yue') {
    if (script === 'Hans') return 'zh-CN';
    if (script === 'Hant' || ['TW','HK','MO'].includes(region) || language === 'yue') return 'zh-TW';
    return 'zh-CN';
  }
  return ['nb','nn'].includes(language) ? 'no' : language;
}

let wordSegmenter;
export function hasEnoughWords(text, minParagraphWords) {
  let count = 0;
  // Stop as soon as the threshold is reached. Numeric labels and literal IDs
  // contain no letters, so they can't turn a venue name into a phrase.
  if (typeof Intl.Segmenter === 'function' &&
      /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u.test(text)) {
    wordSegmenter ??= new Intl.Segmenter(undefined, {granularity:'word'});
    for (const {segment, isWordLike} of wordSegmenter.segment(text)) {
      if (isWordLike && /\p{L}/u.test(segment) && ++count >= minParagraphWords) return true;
    }
  } else {
    // Keep dotted acronyms, contractions and hyphenated names together.
    for (const _ of text.matchAll(/\p{L}[\p{L}\p{M}\p{N}]*(?:['’.\u2010\u2011-][\p{L}\p{M}\p{N}]+)*/gu)) {
      if (++count >= minParagraphWords) return true;
    }
  }
  return false;
}

export function needsTranslation(text, {target, pageLanguage, minParagraphWords}, manual = false) {
  const letters = text.match(/\p{L}/gu)?.length || 0;
  if (!letters || /^(?:https?:\/\/|www\.)\S+$/i.test(text)) return false;
  if (!manual && minParagraphWords > 1 && !hasEnoughWords(text, minParagraphWords)) return false;
  if (target.startsWith('zh') && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)) {
    const han = text.match(/\p{Script=Han}/gu)?.length || 0;
    if (han && han / letters >= 0.35) return pageLanguage.startsWith('zh-') && pageLanguage !== target;
  }
  return true;
}

// Store only a canonical hostname, even when a full link was pasted.
export function normalizeDomain(value) {
  if (typeof value !== 'string') return '';
  const input = value.trim().replace(/^https?:\/\//i, '');
  const authority = input.split(/[/?#]/, 1)[0];
  if (!authority || /[\s@%*\\]/.test(authority)) return '';
  let host;
  try { host = new URL('https://' + authority).hostname.replace(/\.$/, ''); }
  catch { return ''; }
  if (host === 'localhost' || host.startsWith('[')) return host;
  if (host.length > 253 || !host.includes('.') || /^\d+$/.test(authority)) return '';
  return host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : '';
}

export function blockedBy(hostname, excludedDomains) {
  for (const domain of excludedDomains) {
    if (hostname === domain || hostname.endsWith('.' + domain)) return domain;
  }
  return '';
}

export function shouldTranslate({siteAuto, defaultTranslate, pageLanguage, excludedLanguages, hostname, excludedDomains}) {
  return (siteAuto ?? defaultTranslate) && !!pageLanguage &&
    !excludedLanguages.has(pageLanguage) && !blockedBy(hostname, excludedDomains);
}

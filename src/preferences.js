import {fonts, languages, sourceLanguages, styles} from './options.js';
import {blockedBy, normalizeDomain, normalizeLanguage} from './rules.js';
import {endpoint} from './translation/endpoint.js';

const validWordCount = value => Number.isSafeInteger(value) && value >= 0;
const validators = {
  style: value => Object.hasOwn(styles, value),
  font: value => Object.hasOwn(fonts, value),
  target: value => Object.hasOwn(languages, value),
  minParagraphWords: validWordCount,
  defaultTranslate: value => typeof value === 'boolean',
  siteAuto: value => [null, true, false].includes(value),
};

export function readDomains() {
  const values = GM_getValue('excludedDomains', []);
  return new Set(Array.isArray(values) ? values.map(normalizeDomain).filter(Boolean) : []);
}

export class Preferences {
  constructor(origin = location.origin) {
    this.origin = origin;
    this.provider = GM_getValue('provider', 'google');
    this.api = GM_getValue('api', null);
    this.target = GM_getValue('target', 'zh-CN');
    this.style = GM_getValue('style', 'line');
    const font = GM_getValue('font', 'inherit');
    this.font = validators.font(font) ? font : 'inherit';

    // Preserve only the v0.14 opt-out when migrating from characters to words.
    const words = GM_getValue('minParagraphWords', null);
    this.minParagraphWords = validWordCount(words) ? words :
      GM_getValue('minParagraphLength', null) === 0 ? 0 : 2;

    this.siteAuto = GM_getValue(this.siteKey, null);
    this.defaultTranslate = GM_getValue('defaultTranslate', true);
    const initial = ['zh-CN', 'zh-TW'];
    const stored = GM_getValue('excludedLanguages', initial);
    this.excludedLanguages = new Set((Array.isArray(stored) ? stored : initial)
      .filter(key => Object.hasOwn(sourceLanguages, key)));
    this.hostname = new URL(origin).hostname.toLowerCase().replace(/\.$/, '');
    this.excludedDomains = readDomains();
    this.pageLanguage = normalizeLanguage(document.documentElement.lang);
  }

  get activeApi() {
    return this.provider === 'openai' ? this.api : null;
  }

  get siteKey() {
    return this.siteKeyFor(this.origin);
  }

  siteKeyFor(origin) {
    // The origin's opt-in applies only to the selected service and endpoint.
    const prefix = this.activeApi ? 'auto-api:' + endpoint(this.api.base) + ':' : 'auto:';
    return prefix + origin;
  }

  get blockedBy() {
    return blockedBy(this.hostname, this.excludedDomains);
  }

  set(key, value) {
    if (!Object.hasOwn(validators, key) || !validators[key](value)) return false;
    this[key] = value;
    GM_setValue(key === 'siteAuto' ? this.siteKey : key, value);
    return true;
  }

  setProvider(next, config) {
    if (this.provider === next && !config) return false;
    // Switching from an older tab must not overwrite newly saved credentials.
    if (config) GM_setValue('api', config);
    else config = GM_getValue('api', null);
    if (next === 'openai' && !config) return false;
    GM_setValue('provider', next);
    this.provider = next;
    this.api = config;
    this.siteAuto = GM_getValue(this.siteKey, null);
    return true;
  }

  setLanguageExcluded(language, exclude) {
    if (!Object.hasOwn(sourceLanguages, language)) return false;
    if (exclude) this.excludedLanguages.add(language);
    else this.excludedLanguages.delete(language);
    GM_setValue('excludedLanguages', [...this.excludedLanguages]);
    return true;
  }

  setDomainExcluded(input, exclude) {
    const domain = normalizeDomain(input);
    if (!domain) return {error:'请输入有效域名，例如 example.com'};
    // Merge edits made by settings tabs opened from other web pages.
    this.excludedDomains = readDomains();
    if (exclude && this.excludedDomains.has(domain)) return {error:'该域名已在列表中'};
    if (exclude) this.excludedDomains.add(domain);
    else this.excludedDomains.delete(domain);
    GM_setValue('excludedDomains', [...this.excludedDomains]);
    return exclude ? {added:input} : {};
  }
}

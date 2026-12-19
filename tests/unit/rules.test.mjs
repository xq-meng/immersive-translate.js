import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeLanguage, normalizeDomain, blockedBy, shouldTranslate, needsTranslation} from '../../src/rules.js';

test('page language uses explicit script before region and rejects missing labels', () => {
  assert.equal(normalizeLanguage('en_GB'), 'en');
  assert.equal(normalizeLanguage('zh-Hans-HK'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hant-CN'), 'zh-TW');
  assert.equal(normalizeLanguage('zh-HK'), 'zh-TW');
  for (const label of ['', 'und', 'wrong tag']) assert.equal(normalizeLanguage(label), '');
});

test('domain exclusions match the host and its subdomains at label boundaries', () => {
  const domains = new Set([normalizeDomain('https://Example.org:443/page#top')]);
  assert.equal(blockedBy('example.org', domains), 'example.org');
  assert.equal(blockedBy('docs.example.org', domains), 'example.org');
  assert.equal(blockedBy('myexample.org', domains), '');
  assert.equal(normalizeDomain('https://user@example.org'), '');
});

test('site opt-in overrides the default but respects missing labels and exclusions', () => {
  const prefs = {
    defaultTranslate:false, siteAuto:true, pageLanguage:'en', hostname:'example.org',
    excludedLanguages:new Set(['zh-CN', 'zh-TW']), excludedDomains:new Set(['private.org']),
  };
  assert.equal(shouldTranslate(prefs), true);
  assert.equal(shouldTranslate({...prefs, siteAuto:null}), false);
  assert.equal(shouldTranslate({...prefs, pageLanguage:''}), false);
  assert.equal(shouldTranslate({...prefs, pageLanguage:'zh-TW'}), false);
  assert.equal(shouldTranslate({...prefs, hostname:'a.private.org'}), false);
});

test('word minimum filters venue labels, years and code tokens without losing short sentences', () => {
  const prefs = {target:'zh-CN', pageLanguage:'en', minParagraphWords:2};
  for (const text of ['AACL-IJCNLP', 'ICML 2026', 'U.S.A.', 'Introduction', 'See ⟦1⟧', "don't"]) {
    assert.equal(needsTranslation(text, prefs), false, text);
  }
  assert.equal(needsTranslation('I agree.', prefs), true);
  assert.equal(needsTranslation('Introduction', prefs, true), true);
  assert.equal(needsTranslation('Introduction', {...prefs, minParagraphWords:0}), true);
  assert.equal(needsTranslation('https://example.org', prefs, true), false);
});

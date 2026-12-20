import {needsTranslation} from '../rules.js';
import {EXCLUDED, PROSE, SKIP, boundary, LITERAL, COMMENT_UI, OWN, extra, regionName, visible} from './structure.js';
import {inlineComment} from './discussions.js';
import {REDDIT, COMMENT_BODY} from './reddit.js';

export function readBlock(el, prefs, {manual = false, discussion = false, rule} = {}) {
  if (!el.isConnected || el.closest(EXCLUDED) || !visible(el)) return [];
  const outsideArticle = !manual && !discussion && !rule?.include && !el.closest(PROSE) && !(REDDIT && el.closest(COMMENT_BODY));
  const generic = outsideArticle && el.matches('div,li,td,th,section,main,body');
  if (outsideArticle && el.closest('header') && !el.matches('h1')) return [];
  if (generic) {
    const css = getComputedStyle(el);
    if (css.display.includes('grid') || (css.display.includes('flex') && css.flexDirection.startsWith('row'))) return [];
  }
  const parts = [];
  let raw = '', literals = [], end, hasProse = false;
  function read(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      raw += node.data;
      if ((generic || discussion) && /\p{L}/u.test(node.data) && !node.parentElement.closest('a')) hasProse = true;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.matches(SKIP + ',' + boundary) || (rule?.exclude && node.matches(rule.exclude)) || (!manual && extra(node))) return;
      if (discussion && (COMMENT_UI.test(regionName(node)) || inlineComment(node) || node.matches('[rel="author"]'))) return;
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
    const control = discussion && /^(?:reply|report|share|like|upvote|downvote|sort by|show more replies|回复|举报|点赞|分享)$/i.test(text);
    if (!label && !control && (!discussion || hasProse) && needsTranslation(text, prefs, manual)) parts.push({ text, end, literals });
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

export function unchanged(a, b) {
  return a.length === b.length && a.every((p, i) =>
    p.end === b[i].end && p.text === b[i].text &&
    p.literals.length === b[i].literals.length && p.literals.every((v, j) => v === b[i].literals[j]));
}

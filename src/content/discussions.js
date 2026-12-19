import {
  EXCLUDED, COMMENT_TEXT, DISCUSSION_CANDIDATE, HEADINGS, DISCUSSION_TITLE, ROW, COMMENT_ITEM,
  DISCUSSION_NAME, COMMENT_UI, EXTRA_NAME, EXTRA, EXTRA_LABEL, COMMENT_ROW, regionName,
} from './structure.js';

export function discussionRoot(el, roots) {
  if (!roots.size) return null;
  for (let node = el; node; node = node.parentElement) if (roots.has(node)) return node;
  return null;
}

export function inlineComment(el) {
  return el.matches('span') && (el.matches('[itemprop~="text"]') || COMMENT_TEXT.test(regionName(el)));
}

export function findDiscussions() {
  const roots = new Set();
  for (const el of document.body.querySelectorAll(DISCUSSION_CANDIDATE)) {
    if (discussionRoot(el, roots) || el.matches(EXCLUDED + ',a,header,summary,h1')) continue;
    if (el.matches(HEADINGS)) {
      const list = el.nextElementSibling;
      if (list?.matches('ul,ol,section,div,[role="list"]') &&
          DISCUSSION_TITLE.test(el.firstChild?.textContent?.trim()) && list.querySelector(ROW + ',time,[rel="author"]')) roots.add(list);
      continue;
    }
    const name = regionName(el);
    if (el.matches(COMMENT_ITEM) || (DISCUSSION_NAME.test(name) && !COMMENT_UI.test(name) && !EXTRA_NAME.test(name))) {
      roots.add(el);
    }
  }
  return roots;
}

// A thread label locates candidates, but is not enough to translate its whole
// subtree. Look for an explicit text field, a comment item, or repeated rows.
export function discussionText(el, root) {
  if (!el.isConnected || el.closest(EXCLUDED + ',header,summary,details:not([open]),a,[rel="author"]')) return false;
  const feed = el.closest('[role="feed"]');
  if (feed && feed !== root && !root.contains(feed)) return false;
  let field = false, item = false, row = false, list = false, aboveMain = false, outside = false;
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    if (node.matches(EXTRA) || EXTRA_LABEL.test(node.getAttribute('aria-label'))) return false;
    let name = regionName(node, aboveMain);
    // Some lists put the author's identifier on the entire row. An author
    // label inside the row is still excluded by the normal metadata rules.
    if (node.matches(ROW) && COMMENT_ROW.test(name)) name = name.replace(/\b(?:comment|reply)-author-\S+/gi, '');
    if (COMMENT_UI.test(name)) return false;
    // A layout class can describe several adjacent columns at once. Only
    // let a distinct inner discussion override such a mixed wrapper.
    if (EXTRA_NAME.test(name)) {
      const mixedLayout = outside && list &&
        DISCUSSION_NAME.test(name) && !/sidebar|side-bar|right-rail|recommend|sponsored/i.test(name);
      if (!mixedLayout) return false;
    }
    if (!outside) {
      if (node.matches('ol,ul,[role="list"]')) list = true;
      if (node.matches(COMMENT_ITEM) || COMMENT_ROW.test(name)) item = true;
      if (COMMENT_TEXT.test(name) || node.matches('[itemprop~="text"]')) field = true;
      if (!field && !item && !row && node !== root) {
        const peers = node.matches(ROW) ? ROW : node.matches('div') ? 'div' : '';
        const repeated = peers && (node.previousElementSibling?.matches(peers) || node.nextElementSibling?.matches(peers));
        if (peers === ROW || repeated) {
          row = (peers === ROW && repeated) || !!node.querySelector('time,[itemprop~="author"],[rel="author"]');
        }
      }
      if (node === root) outside = true;
    }
    if (node.matches('main,[role="main"]')) aboveMain = true;
  }
  return field || item || row;
}

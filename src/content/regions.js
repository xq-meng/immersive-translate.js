import {EXCLUDED, MAIN, PROSE, CONTENT, allowed, extra, visible} from './structure.js';
import {discussionRoot} from './discussions.js';
import {redditRegions} from './reddit.js';

// Score original, non-link prose only. Injected translations must never affect selection.
export function proseSize(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      return node.matches(EXCLUDED + ',a') || extra(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  });
  let size = 0;
  while (size < 12000 && walker.nextNode()) size += walker.currentNode.data.trim().length;
  return size;
}

function strongest(elements) {
  if (elements.length < 2) return elements[0];
  let winner, best = -1;
  for (const el of elements) {
    const score = proseSize(el);
    if (score > best) { winner = el; best = score; }
  }
  return winner;
}

// Pages without landmarks: prefer a cluster of paragraphs over scattered UI text.
function inferContent(discussions) {
  const scores = new Map();
  function add(el, weight) {
    scores.set(el, (scores.get(el) || 0) + weight);
  }
  for (const p of document.querySelectorAll('p,blockquote')) {
    if (discussionRoot(p, discussions) || !allowed(p) || p.closest('header,a') || !visible(p)) continue;
    const size = proseSize(p);
    if (size < 2) continue;
    const container = p.parentElement;
    const weight = 30 + Math.min(size, 500);
    add(container, weight);
    if (container !== document.body && container.parentElement !== document.body) add(container.parentElement, weight * 0.55);
  }
  if (!scores.size) {
    for (const el of document.querySelectorAll('div,section')) {
      if (el.querySelector('div,section') || el.closest('header,a') || discussionRoot(el, discussions) || !allowed(el) || !visible(el)) continue;
      const size = proseSize(el);
      if (size < 60) continue;
      add(el, size);
      if (el.parentElement !== document.body) add(el.parentElement, size * 0.6);
    }
  }
  let winner, best = 0;
  for (const [el, score] of scores) {
    if (score > best) { best = score; winner = el; }
  }
  if (!winner) return [];
  if (winner !== document.body) return [winner];
  return [...document.body.children].filter(el => el.matches('p,h1,h2,h3,blockquote,figure,ul,ol') && allowed(el));
}

export function mainRegions(postId, discussions) {
  if (postId) return redditRegions(postId);
  const candidates = (root, selector) => [...root.querySelectorAll(selector)].filter(el =>
    !discussionRoot(el, discussions) && allowed(el) && (visible(el) || getComputedStyle(el).display === 'contents'));
  const main = strongest(candidates(document.body, MAIN));
  const area = main || document.body;
  const articles = candidates(area, PROSE).filter(el => !el.parentElement.closest(PROSE));
  let regions;
  if (articles.length) {
    const feed = articles[0].closest('[role="feed"]');
    regions = feed && articles.every(el => feed.contains(el)) ? articles : [strongest(articles)];
  } else {
    const content = strongest(candidates(area, CONTENT)) || main;
    regions = content ? [content] : inferContent(discussions);
  }
  // A document title often precedes the article, for example on wiki pages.
  if (regions.length === 1 && !regions[0].matches('h1') && !regions[0].querySelector('h1')) {
    const title = candidates(area, 'h1').find(h => !h.closest('body > header') &&
      !h.closest(PROSE) && (h.compareDocumentPosition(regions[0]) & Node.DOCUMENT_POSITION_FOLLOWING));
    if (title) regions.unshift(title);
  }
  return regions;
}

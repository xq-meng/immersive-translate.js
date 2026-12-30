import {BatchQueue} from './translation/queue.js';
import {needsTranslation} from './rules.js';
import {readBlock, unchanged} from './content/blocks.js';
import {render, styleTranslation} from './content/render.js';
import {mainRegions} from './content/regions.js';
import {stitch} from './content/sites/stitch.js';
import {siteFor, ruleFor, siteExcluded, siteRegions, inSiteRegion, closestBlock} from './content/sites/index.js';
import {REDDIT, COMMENT_BODY, redditPostId, redditCommentAllowed} from './content/reddit.js';
import {discussionRoot, discussionText, inlineComment, findDiscussions} from './content/discussions.js';
import {
  BLOCK, OWN, COMMENT_BLOCK, LANDMARK, EXTRA_NAME, DISCUSSION_NAME, ROW, DISCUSSION_CANDIDATE,
  extra, allowed,
} from './content/structure.js';

// Each activation owns its observers, queue and cancellation signal.
export class Reading {
  constructor({full, prefs, service, onChange, onEmpty}) {
    this.prefs = prefs;
    this.onChange = onChange;
    this.onEmpty = onEmpty;
    this.full = full;
    this.site = full ? siteFor(location.hostname) : undefined;
    this.controller = new AbortController();
    this.near = new Set();
    this.regions = [];
    this.discussions = new Set();
    this.manual = new Set();
    this.exceptions = new Set();
    this.records = new Map();
    this.work = new Set();
    this.batches = new BatchQueue(this.controller.signal, service, prefs.target, onChange, {
      sourceLanguage:prefs.pageLanguage, credential:prefs.activeApi?.key,
    });
    this.dirty = new Set();
    this.roots = new Set();
    this.viewport = new IntersectionObserver(entries => {
      if (this.controller.signal.aborted) return;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          this.near.add(entry.target);
          this.refresh(entry.target);
        } else {
          this.near.delete(entry.target);
        }
      }
    }, {
      // An implicit cross-origin root ignores the prefetch margin. In an
      // embedded document use its own scrolling viewport instead.
      root: window === window.top ? null : document,
      rootMargin: '240px 0px ' + Math.round(window.innerHeight * 2) + 'px 0px',
    });
    this.changes = new MutationObserver(list => this.changed(list));
    this.changes.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'translate', 'contenteditable', 'role', 'class', 'id',
        'aria-label', 'aria-labelledby', 'itemprop', 'itemtype', 'data-testid', 'data-comment-id', 'data-reply-id',
        ...(this.site && this.site.pages.some(page => page.watchStyle) ? ['style'] : []),
        ...(REDDIT ? ['slot', 'post-id', 'postid', 'collapsed', 'is-comment-deleted'] : [])],
    });
    if (full && (REDDIT || this.site)) {
      const navigation = () => this.changed([]);
      const options = {signal:this.controller.signal};
      window.navigation?.addEventListener('currententrychange', navigation, options);
      window.addEventListener('popstate', navigation, options);
    }
    if (full) this.selectContent();
  }

  inContent(el) {
    if (window !== window.top && this.site === stitch && !this.rule) return false;
    if (REDDIT && this.postId !== redditPostId()) return false;
    if (this.site && this.rule !== ruleFor(this.site, location.pathname)) return false;
    if (this.rule?.include) return inSiteRegion(el, this.rule);
    if (siteExcluded(el, this.rule)) return false;
    const discussion = discussionRoot(el, this.discussions);
    if (discussion) return discussionText(el, discussion);
    const region = this.regions.find(root => root.contains(el));
    if (!region) return false;
    return this.postId && region.matches('shreddit-comment-tree')
      ? redditCommentAllowed(el, region, this.postId) : allowed(el);
  }

  selectContent() {
    this.postId = redditPostId();
    const rule = ruleFor(this.site, location.pathname);
    const changedRule = this.rule !== rule;
    this.rule = rule;
    // Keep discussion roots separate from prose scoring, even when they
    // are siblings of the article. Nested replies share the same observer.
    this.discussions = REDDIT || rule?.include ? new Set() : findDiscussions();
    const regions = rule?.include ? siteRegions(rule) : mainRegions(this.postId, this.discussions);
    regions.push(...this.discussions);
    if (!changedRule && regions.length === this.regions.length && regions.every((el, i) => el === this.regions[i])) return;
    this.regions = regions;
    this.viewport.disconnect();
    this.near.clear();
    for (const root of regions) this.scan(root);
  }

  scan(root) {
    if (discussionRoot(root, this.discussions)) {
      const observe = el => {
        if (!el.matches('span') || inlineComment(el)) this.viewport.observe(el);
      };
      if (root.matches(COMMENT_BLOCK)) observe(root);
      for (const el of root.querySelectorAll(COMMENT_BLOCK)) observe(el);
      return;
    }
    // Observe only the text slots, including replies inserted after expansion.
    if (this.postId && root.closest('shreddit-comment-tree') && !root.closest(COMMENT_BODY)) {
      for (const body of root.querySelectorAll(COMMENT_BODY)) this.scan(body);
      return;
    }
    if (!this.inContent(root)) return;
    if (root.matches(BLOCK) || (this.rule?.include && root.matches(this.rule.include))) this.viewport.observe(root);
    for (const el of root.querySelectorAll(BLOCK)) {
      if (!this.rule?.exclude || !el.closest(this.rule.exclude)) this.viewport.observe(el);
    }
  }

  changed(list) {
    if (this.full && REDDIT && this.postId !== redditPostId()) this.roots.add(document.body);
    if (this.site && this.rule !== ruleFor(this.site, location.pathname)) this.roots.add(document.body);
    for (const m of list) {
      const el = m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement;
      if (!el || el.closest(OWN)) continue;
      if (m.attributeName === 'style' && !this.rule?.watchStyle) continue;
      if (!this.rule && m.type === 'attributes' && ['class', 'id'].includes(m.attributeName) &&
          !(this.postId && m.attributeName === 'id') &&
          !el.matches(LANDMARK) && !this.regions.includes(el) && !extra(el) &&
          !EXTRA_NAME.test(m.oldValue || '') && !DISCUSSION_NAME.test(m.oldValue || '') &&
          !discussionRoot(el, this.discussions)) continue;
      if (m.type === 'childList') {
        const nodes = [...m.addedNodes, ...m.removedNodes];
        if (nodes.every(n => n.nodeType === 1 && n.matches(OWN))) continue;
        if (this.rule?.include && m.removedNodes.length) this.roots.add(el);
        for (const n of m.removedNodes) {
          if (n.nodeType !== 1 || n.isConnected || !this.full) continue;
          this.viewport.unobserve(n);
          for (const child of n.querySelectorAll(this.discussions.size || this.rule?.include ? COMMENT_BLOCK : BLOCK)) this.viewport.unobserve(child);
        }
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) {
            this.roots.add(n);
            // A second row can turn an ambiguous first item into a discussion.
            if (n.matches(ROW + ',div') && discussionRoot(el, this.discussions)) {
              for (const sibling of [n.previousElementSibling, n.nextElementSibling]) {
                if (sibling?.matches(ROW + ',div')) this.roots.add(sibling);
              }
            }
          }
        }
      }
      if (m.type === 'attributes' || (this.rule?.field && el.matches(this.rule.field.label))) this.roots.add(el);
      const block = this.discussions.size && inlineComment(el) ? el : closestBlock(el, this.rule);
      if (block) this.dirty.add(block);
    }
    if (this.timer || (!this.roots.size && !this.dirty.size)) return;
    this.timer = setTimeout(() => this.flushChanges(), 180);
  }

  needsRescan() {
    if (this.site && this.rule !== ruleFor(this.site, location.pathname)) return true;
    if (this.rule?.include) return this.roots.size > 0;
    if (!this.regions.length) return true;
    for (const region of this.regions) {
      const discussion = this.discussions.has(region) || region.matches('shreddit-comment-tree');
      if (discussion ? !region.isConnected : !allowed(region)) return true;
    }
    for (const el of this.roots) {
      if (this.regions.includes(el)) return true;
      if (discussionRoot(el, this.discussions)) continue;
      if (el.matches(LANDMARK) || el.querySelector(LANDMARK)) return true;
      if (!this.regions.some(root => root.contains(el))) return true;
      if (!REDDIT && (el.matches(DISCUSSION_CANDIDATE) || el.querySelector(DISCUSSION_CANDIDATE))) return true;
    }
    return false;
  }

  flushChanges() {
    this.timer = null;
    if (this.full && this.needsRescan()) this.selectContent();
    for (const el of this.records.keys()) {
      if (!el.isConnected || (!this.manual.has(el) && !this.inContent(el))) this.forget(el);
    }
    for (const set of [this.near, this.exceptions, this.manual]) {
      for (const el of set) if (!el.isConnected) set.delete(el);
    }
    if (!this.full && !this.manual.size && !this.controller.signal.aborted) return this.onEmpty();
    for (const root of this.roots) {
      if (this.full) this.scan(root);
      for (const el of this.near) if (root.contains(el)) this.dirty.add(el);
      for (const el of this.manual) if (root.contains(el)) this.dirty.add(el);
    }
    for (const el of this.dirty) this.refresh(el);
    this.dirty.clear();
    this.roots.clear();
    this.onChange();
  }

  forget(el) {
    const record = this.records.get(el);
    if (!record) return;
    this.records.delete(el);
    this.work.delete(record);
    for (const node of record.nodes) node.remove();
  }

  wanted(el) {
    return el.isConnected && (this.manual.has(el) ||
      (this.near.has(el) && !this.exceptions.has(el) && this.inContent(el)));
  }

  toggle(el) {
    if (this.manual.delete(el) || this.records.has(el)) {
      if (this.full) this.exceptions.add(el);
    } else {
      this.exceptions.delete(el);
      this.manual.add(el);
    }
    this.refresh(el);
    if (!this.full && !this.manual.size) return this.onEmpty();
    this.onChange();
  }

  refresh(el) {
    const old = this.records.get(el);
    if (!this.wanted(el)) {
      if (old) this.forget(el);
      return;
    }
    const parts = this.read(el);
    if (old && unchanged(old.parts, parts) && old.nodes.every(n => n.isConnected)) return;
    this.forget(el);
    if (!parts.length) return;
    const record = { el, parts, nodes: [], state: 'queued' };
    this.records.set(el, record);
    this.run(record);
    this.onChange();
  }

  read(el) {
    const manual = this.manual.has(el);
    return readBlock(el, this.prefs, {
      manual, rule:manual ? null : this.rule, discussion:!manual && !!discussionRoot(el, this.discussions),
    });
  }

  restyle() {
    for (const record of this.records.values()) {
      for (const node of record.nodes) styleTranslation(node, this.prefs);
    }
  }

  refilter() {
    // Preserve translations and pending requests for blocks that still qualify.
    for (const [el, record] of this.records) {
      if (!this.near.has(el) && !this.manual.has(el) && record.parts.some(p => !needsTranslation(p.text, this.prefs))) {
        this.forget(el);
      }
    }
    for (const el of this.near) this.refresh(el);
    this.onChange();
  }

  async run(record) {
    record.stage = '';
    this.work.add(record);
    const { el, parts } = record;
    const current = () => !this.controller.signal.aborted && this.records.get(el) === record &&
      (this.manual.has(el) ? el.isConnected : this.inContent(el));
    const consumer = {record, needed:() => current() && unchanged(parts, this.read(el))};
    try {
      const values = await Promise.all(parts.map(part =>
        this.batches.translate(part.text, consumer)));
      if (!current()) return;
      if (!unchanged(parts, this.read(el))) return this.refresh(el);
      parts.forEach((part, i) => {
        const node = render(part, values[i], this.prefs);
        if (node) record.nodes.push(node);
      });
      record.state = 'done';
    } catch (error) {
      if (!current()) return;
      if (error.name === 'AbortError') return this.refresh(el);
      record.state = 'error';
      record.error = error.message;
    } finally {
      if (!this.controller.signal.aborted) this.onChange();
    }
  }

  retry() {
    this.batches.paused = '';
    for (const record of this.records.values()) {
      if (record.state === 'error') {
        record.state = 'queued';
        this.run(record);
      }
    }
    this.onChange();
  }

  stop() {
    this.changes.disconnect();
    this.viewport.disconnect();
    clearTimeout(this.timer);
    this.controller.abort();
    for (const el of this.records.keys()) this.forget(el);
  }
}

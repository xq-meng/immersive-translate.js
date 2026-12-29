// Read only inline content owned by the current block. Nested blocks get their own turn.
export const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,dt,dd,blockquote,figcaption,caption,td,th,summary,div,section,article,main,body';
export const OWN = '[data-duidu-ui],[data-duidu-text]';
export const LITERAL = 'code,kbd,samp,math,.katex,.MathJax,mjx-container';
export const SKIP = [
  OWN, 'script,style,template,noscript,pre,svg,canvas,iframe,video,audio',
  'form,button,input,select,textarea,label,nav,footer,menu,dialog',
  // GitHub marks inline code as notranslate. Keep its local placeholder via LITERAL.
  '[hidden],[inert],[aria-hidden="true"],[translate="no"],.notranslate:not(code),.sr-only,.visually-hidden',
  '[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
  '[role="button"],[role="navigation"],[role="menu"],[role="toolbar"]',
].join(',');
export const EXCLUDED = SKIP + ',' + LITERAL;
export const boundary = BLOCK + ',ul,ol,dl,table,figure,aside,header,footer,nav,hr,pre,details,form';
export const PROSE = [
  'article,[role="article"],[itemprop~="articleBody"],.markdown-body,.mw-parser-output',
  '.article-body,.article-content,.entry-content,.post-body,.post-content,.story-body',
  '#article-body,#article-content,#js_content,.theme-doc-markdown,.vp-doc',
].join(',');
export const MAIN = 'main,[role="main"],[role="feed"]';
export const CONTENT = '#main,#content,#main-content,.main-content,.page-content,#mw-content-text';
export const LANDMARK = [PROSE, MAIN, CONTENT].join(',');
export const EXTRA = [
  'aside,[role="banner"],[role="complementary"],[role="contentinfo"],[role="search"]',
  '[role="dialog"],[role="menubar"],[role="tablist"],[role="status"]',
  '[itemprop~="author"],[aria-modal="true"],address,time',
  '.mw-editsection,.mw-references-wrap,.reflist,.navbox,.sistersitebox,.hatnote,.baseline-indicator',
  '.mw-parser-output section[aria-labelledby="Notes"],sup.reference,[role="doc-bibliography"]',
].join(',');
export const EXTRA_NAME = new RegExp('(?:^|[^a-z0-9])(?:' + [
  'sidebar|side-bar|right-rail|nav|navbar|navigation|menu|footer|site-header|masthead|topbar',
  'breadcrumbs?|toc|table-of-contents|pagination|toolbar|actions|byline|author|metadata|post-meta|article-meta',
  'tags|share|sharing|social|related|recommend(?:ed|ations?)?',
  'suggestions?|read-next|more-stories|trending|popular-posts|ads?|advert(?:isement)?|adslot|sponsored',
  'promo|newsletter|subscribe|cookie|popup|modal|widget',
].join('|') + ')(?:[^a-z0-9]|$)', 'i');

export const COMMENT_ITEM = '[role="comment"],[itemprop~="comment"],[itemtype$="/Comment" i],[data-comment-id],[data-reply-id]';
export const DISCUSSION_NAME = /(?:^|[^a-z0-9])(?:comments?|commentlist|replies|reply|discussion|disqus)(?:[^a-z0-9]|$)|评论|評論|留言|回复|回覆/i;
const DISCUSSION_HINT = [COMMENT_ITEM, ...['class','id','data-testid','aria-label','aria-labelledby'].flatMap(attr =>
  ['comment','reply','replies','discussion','disqus','评论','評論','留言','回复','回覆'].map(word =>
    '[' + attr + '*="' + word + '" i]'))].join(',');
export const COMMENT_TEXT = /(?:^|[^a-z0-9])(?:comment|reply|discussion)[-_]+(?:text|body|content|copy|message|markdown)(?:[^a-z0-9]|$)/i;
export const COMMENT_ROW = /(?:^|[\s_-])(?:comment|reply)(?:$|\s|[-_]+(?:item|entry|row|\d+)(?:$|[\s_-]))/i;
export const COMMENT_UI = /(?:^|[^a-z0-9])(?:user(?:name)?|avatar|profile|date|time|timestamp|meta|header|actions?|controls?|votes?|score|likes?|badges?|permalink|count|sort|pagination|form|editor|composer|login|sign-in|load-more|show-more|reply-link)(?:[^a-z0-9]|$)/i;
export const ROW = 'article,li,[role="article"],[role="listitem"]';
export const DISCUSSION_TITLE = /^(?:\d+\s*)?(?:comments?|replies|discussion|评论区?|評論區?|留言|回复|回覆)(?:\s*[(（]?\d+[)）]?)?$/i;
export const COMMENT_BLOCK = BLOCK + ',span';
export const HEADINGS = 'h2,h3,h4,[role="heading"]';
export const DISCUSSION_CANDIDATE = DISCUSSION_HINT + ',' + HEADINGS;
export const EXTRA_LABEL = /^(相关推荐|推荐阅读|侧边栏|目录|广告|分享)$/;

export function regionName(el, aboveMain = false) {
  // Layout wrappers often encode the state of a sibling nav or sidebar in their classes.
  const classes = el.getAttribute('class') || '';
  return [el.matches('h1,h2,h3,h4,h5,h6') ? '' : el.id,
    aboveMain ? classes.replace(/[-_](?:nav|sidebar)\b/gi, '') : classes,
    el.getAttribute('data-testid'), el.getAttribute('aria-label'), el.getAttribute('aria-labelledby')]
    .join(' ').replace(/([a-z])([A-Z])/g, '$1-$2').replace(/\b(?:has|with|no)[-_]sidebar\b/gi, '');
}

export function extra(el, aboveMain = false) {
  if (el.matches(EXTRA + ',' + COMMENT_ITEM)) return true;
  if (/^(see[-_ ]also|external[-_ ]links|further[-_ ]reading|references|feedback)$/i.test(el.getAttribute('aria-labelledby'))) return true;
  const name = regionName(el, aboveMain);
  return EXTRA_NAME.test(name) || DISCUSSION_NAME.test(name) || EXTRA_LABEL.test(el.getAttribute('aria-label'));
}

export function allowed(el, stopAt = document.body) {
  if (!el.isConnected || el.closest(EXCLUDED)) return false;
  let aboveMain = false;
  for (let node = el; node && node !== stopAt; node = node.parentElement) {
    if (extra(node, aboveMain)) return false;
    if (!aboveMain && node.matches('main,[role="main"]')) aboveMain = true;
  }
  return true;
}

export function visible(el) {
  if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const css = getComputedStyle(el);
  return css.display !== 'none' && css.visibility === 'visible' && css.opacity !== '0';
}

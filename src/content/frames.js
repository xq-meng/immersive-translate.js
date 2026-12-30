import {allowed, extra, visible, PROSE, LANDMARK} from './structure.js';
import {proseSize} from './regions.js';
import {STITCH, DOCS, docsPath} from './sites/stitch.js';

const widgets = /(?:^|[\W_])(?:ads?|adserver|advert(?:isement)?|sponsored|banner|captcha|recaptcha|auth|login|sign[-_]?in|checkout|payment|player|video|chat|widget|editor|toolbar)(?:$|[\W_])|广告|登录|验证码|支付|播放器|编辑器/i;
const editor = 'input[type="password"],input[autocomplete^="cc-"],[contenteditable]:not([contenteditable="false"]),[role="textbox"],textarea,.monaco-editor,.cm-editor';
const landmarks = LANDMARK + ',[data-pagefind-body]';

// Count non-link prose, ignoring menus, code, comments and our own translations.
// A short loading message or a list of links is not a document.
function hasDocument(doc) {
  const body = doc.body;
  if (!body) return false;
  let count = 0, size = 0;
  for (const p of body.querySelectorAll('p,blockquote:not(:has(p))')) {
    if (!visible(p) || !allowed(p, body) || p.closest('header,a')) continue;
    const n = proseSize(p);
    if (n < 20) continue;
    size += n;
    count++;
    if (size >= 120 || (count >= 2 && size >= 65)) return true;
    const root = p.closest(landmarks);
    if (root && n >= 35 && root.querySelector('h1,h2,[role="heading"]')) return true;
  }
  return [...body.querySelectorAll(PROSE)].some(el =>
    visible(el) && allowed(el, body) && proseSize(el) >= 180);
}

function isWidget(frame, url) {
  return !frame.parentElement || !allowed(frame.parentElement, frame.ownerDocument.body) ||
    extra(frame) || frame.matches('[hidden],[inert],[aria-hidden="true"],[translate="no"],.notranslate,[srcdoc]') ||
    widgets.test([frame.name, frame.title, frame.id, frame.className, url.hostname, url.pathname].join(' '));
}

// A shell may hand its menu to one dominant document, never to every embed.
export function mainFrame(doc) {
  const frames = doc.getElementsByTagName('iframe');
  if (!frames.length) return;
  const view = doc.defaultView;
  const {innerWidth:w, innerHeight:h} = view;
  const stitch = view.location.origin === STITCH && docsPath.test(view.location.pathname);
  let best, area = 0;
  for (const frame of frames) {
    if (!frame.src || !frame.contentWindow || !visible(frame)) continue;
    const rect = frame.getBoundingClientRect();
    const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
    const width = Math.min(w, rect.right) - left, height = Math.min(h, rect.bottom) - top;
    const size = width * height;
    if (width < w * .5 || height < h * .4 || size < w * h * .32 || size <= area) continue;
    let url;
    try { url = new URL(frame.src); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || isWidget(frame, url)) continue;
    if (stitch && (url.origin !== DOCS || !docsPath.test(url.pathname))) continue;
    if (doc.elementFromPoint(left + width / 2, top + height / 2) !== frame) continue;
    best = {element:frame, origin:url.origin};
    area = size;
  }
  if (best && !hasDocument(doc)) return best;
}

export function readableFrame(outerOrigin) {
  if (location.origin === DOCS || outerOrigin === STITCH) {
    return outerOrigin === STITCH && location.origin === DOCS &&
      docsPath.test(location.pathname) && !!document.querySelector('main[data-pagefind-body]');
  }
  if (document.designMode === 'on' || widgets.test(location.pathname) ||
      [...document.querySelectorAll(editor)].some(visible)) return false;
  return hasDocument(document);
}

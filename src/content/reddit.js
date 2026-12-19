import {MAIN, allowed} from './structure.js';

export const REDDIT = /^(?:(?:www|sh|new|m)\.)?reddit\.com$/.test(location.hostname);
export const COMMENT_BODY = '[slot="comment"]:not(shreddit-comment),[id^="t1_"][id$="-comment-rtjson-content"],shreddit-comment > article:not([slot])';

export function redditPostId() {
  if (!REDDIT) return null;
  const match = location.pathname.match(/^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/|$)/i);
  return match ? 't3_' + match[1].toLowerCase() : null;
}

function redditTreeMatches(tree, postId) {
  if (tree.closest('aside,[role="complementary"],shreddit-post,[role="feed"],.sidebar,.recommendations,.related-posts')) return false;
  const id = tree.getAttribute('post-id') || tree.getAttribute('postid');
  if (id) return id === postId;
  // Some layouts supply the post ID only on individual comments.
  const post = document.getElementById(postId);
  return !!post && tree.closest(MAIN) === post.closest(MAIN);
}

export function redditCommentAllowed(el, tree, postId) {
  const body = el.closest(COMMENT_BODY);
  const comment = body?.closest('shreddit-comment');
  if (!comment || el.closest('shreddit-comment') !== comment || !redditTreeMatches(tree, postId)) return false;
  const id = comment.getAttribute('postid') || comment.getAttribute('post-id');
  if (id && id !== postId) return false;
  if (comment.hasAttribute('is-comment-deleted') ||
      el.closest('shreddit-comment[collapsed],details:not([open]),summary,shreddit-comment-action-row')) return false;
  // The body and its ancestors are themselves labelled "comment". Keep all
  // visibility and editor exclusions, but check unrelated UI only inside it.
  return allowed(el, body);
}

export function redditRegions(postId) {
  // The feed and recommendations can remain mounted while the post is loading.
  const post = document.getElementById(postId);
  const title = document.getElementById('post-title-' + postId) || post?.querySelector('h1[slot="title"]');
  const body = document.getElementById(postId + '-post-rtjson-content') || post?.querySelector('[slot="text-body"]');
  const trees = [...document.querySelectorAll('shreddit-comment-tree')].filter(tree => redditTreeMatches(tree, postId));
  return [title, body].filter(el => el && allowed(el)).concat(trees);
}

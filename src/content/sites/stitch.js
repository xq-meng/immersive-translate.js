export const STITCH = 'https://stitch.google.com';
export const DOCS = 'https://app-companion-430619.appspot.com';
export const docsPath = /^\/docs(?:\/|$)/;

export const stitch = {
  hosts: [new URL(DOCS).hostname],
  pages: [{
    path: docsPath,
    include: 'main[data-pagefind-body]',
    exclude: '.category-type, .sl-anchor-link, .expressive-code',
  }],
};

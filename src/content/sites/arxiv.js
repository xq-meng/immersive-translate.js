export const arxiv = {
  hosts: ['arxiv.org', 'www.arxiv.org', 'browse.arxiv.org', 'export.arxiv.org', 'ar5iv.labs.arxiv.org'],
  pages: [
    {
      path: /^\/abs\//,
      include: 'h1.title, blockquote.abstract',
      exclude: '.descriptor',
    },
    {
      path: /^\/html\//,
      include: 'article.ltx_document, main.ltx_document',
      exclude: [
        '.ltx_authors', '.ltx_role_author', '.ltx_affiliation', '.ltx_contact', '.ltx_dates',
        '.ltx_TOC', '.ltx_toc', '.ltx_bibliography', '.ltx_biblist', '.ltx_bibitem',
        '.ltx_page_header', '.ltx_page_footer', '.ltx_equation', '.ltx_equationgroup',
        '.ltx_tabular', '.ltx_listing', '.ltx_listingline', '.ltx_title > .ltx_tag',
        '.ltx_caption > .ltx_tag',
      ].join(','),
    },
    {
      path: /^\/list\//,
      include: '#dlpage .list-title, #dlpage .list-abstract, #dlpage dd .meta > p.mathjax',
      exclude: '.descriptor',
    },
    {
      path: /^\/search(?:\/|$)/,
      include: [
        '.arxiv-result p.title', '.arxiv-result .abstract-short', '.arxiv-result .abstract-full',
        '.arxiv-result p.abstract:not(:has(.abstract-short, .abstract-full))',
      ].join(','),
      exclude: 'p.abstract > .search-hit:first-child, p.abstract a[onclick]',
      watchStyle: true, // "More" switches between short and full abstracts in place.
    },
  ],
};

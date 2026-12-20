// OpenReview renders plain fields as spans and Markdown fields as divs. The
// field name lives in a sibling, and is not part of the text to translate.
const notes = {
  exclude: [
    '.note-private', '.note.deleted', '.forum-note.trashed', '.note-editor-edit',
    '.note-content-container.collapsed', '.private-contents-icon ~ .note-content-value',
    '.note-content-field', '.attachment-download-link', '.pdf-link', '.html-link',
    '.forum-content-link', '.signatures', '.readers', '.invitation-buttons',
    '.heading > h4 > span', // Generated titles may contain reviewer identifiers.
  ].join(','),
  field: {
    value: '.note-content-value',
    label: '.note-content-field',
    ignore: /^(?:(?:paper |submission )?(?:number|id)|authors?|author ids?|keywords?|primary area|subject areas?|venue|license|pdf|code|supplementary material|external ids?|(?:overall |final )?(?:rating|score|confidence|recommendation)|soundness|presentation|contribution|reviewer confidence|confidential comments?.*)$/i,
  },
};

export const openreview = {
  hosts: ['openreview.net', 'www.openreview.net'],
  pages: [
    {
      path: /^\/$/,
      exclude: '.conferences, .venue-list, .note-authors',
    },
    {
      path: /^\/all-venues\/?$/,
      exclude: '.conferences, main ul:has(a[href*="/group?id="])',
    },
    {
      ...notes,
      path: /^\/forum(?:\/|$)/,
      include: [
        '.forum-title h2', '.citation_title', '.note-content .note-content-value',
        '.forum-replies-container .heading > h4:not(.minimal-title)',
        '#forum-replies .heading > h4:not(.minimal-title)',
      ].join(','),
    },
    {
      ...notes,
      path: /^\/(?:group|search)\/?$/,
      include: '.note > h4, .note .note-content-value, .note-content-list .note-content-value',
    },
  ],
};

export const github = {
  hosts: ['github.com', 'www.github.com'],
  pages: [
    {
      path: /^\/[^/]+\/[^/]+\/issues\/\d+\/?$/,
      // GitHub wraps the description in the same layout as the author header.
      // Select the rendered Markdown separately from timeline events and drafts.
      include: [
        'h1:has(> [data-testid="issue-title"])',
        '[data-testid="issue-body-viewer"]',
        '.react-issue-comment [data-testid="markdown-body"]',
      ].join(','),
      // Keep the issue number next to the original title, above the translation.
      exclude: '[data-testid="issue-title"] ~ *',
    },
  ],
};

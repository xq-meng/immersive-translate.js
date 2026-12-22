export const gitlab = {
  hosts: ['gitlab.com', 'www.gitlab.com'],
  // Self-managed instances can serve the projects dashboard at their root.
  meta: 'meta[property="og:site_name" i][content="GitLab" i]',
  pages: [
    {
      path: /^\//,
      // A project description lives in the same row as the namespace and name.
      exclude: '.project-row .project-title, .projects-list .project-full-name',
    },
  ],
};

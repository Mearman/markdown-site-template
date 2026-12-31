/* Addresses that were published once and have since been removed on purpose. Every other published post and page address must stay reachable. These are the template's sample content. */
const retiredUrls: readonly string[] = ['/posts/writing-posts-as-markdown-files/', '/posts/publishing-drafts-when-ready/', '/pages/how-this-sample-site-works/'];

/** Everything that identifies the site and its author. Edit this file first after creating a repository from the template. */
export const siteConfig = {
  /** The name shown as the home page heading, in the header and in page metadata. */
  name: 'Your Name',
  /** The name under the installed app's icon. */
  shortName: 'Site',
  /** The origin the site is served from, with no trailing slash. The site must be served from the root of this origin. */
  url: 'https://site.example',
  /** The GitHub account shown and linked on the home page, whose gists count as the author's own work. */
  github: 'octocat',
  /** The GitHub accounts and organisations whose repositories and releases count as the author's own work. */
  owners: ['octocat', 'example-org'],
  /** The repository holding the site's source, as `owner/name`. Published content may not link to its files, so that a private source stays unlinked. */
  repository: 'octocat/my-site',
  /** Addresses that were published once and have since been removed on purpose. Every other published post and page address must stay reachable. These are the template's sample content. */
  retiredUrls,
  /** The line under the name on the home page. */
  tagline: 'I suppose I should have a website.',
} as const;

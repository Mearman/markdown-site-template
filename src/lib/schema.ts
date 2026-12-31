import { z } from 'zod';

import { isValidPath } from './hierarchy';
import { slugSegment } from './paths';

const slug = z.string().refine(isValidPath, { error: 'must be slash-separated lower-case slugs' });
const repoSlug = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/);
const urlSlug = z.string().regex(slugSegment, { error: 'must be lower-case ASCII letters and digits joined by single hyphens, with no hyphen at either end' });
const role = z.enum(['author', 'contributor']);
const isoDateLength = 'YYYY-MM-DD'.length;

export const publication = z.union([z.boolean(), z.literal('unlisted')]).default(false);
export type Publication = z.output<typeof publication>;

export const repoReference = z.union([
  repoSlug.transform((repo) => ({ repo })),
  z.strictObject({ note: z.string().optional(), repo: repoSlug, role: role.optional() }),
]);

const shared = {
  description: z.string().min(1).optional(),
  image: z.string().min(1).optional(),
  published: publication,
  repos: z.array(repoReference).default([]),
  tags: z.array(slug).default([]),
  title: z.string().min(1).optional(),
} as const;

export const frontMatter = z.strictObject({
  ...shared,
  /* Other names a post or page is known by, each written in any case: its kebab-cased form redirects to the page and both its kebab-cased and title-cased forms are in the search index. */
  aliases: z.array(z.string()).default([]),
  date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.date().transform((d) => d.toISOString().slice(0, isoDateLength))]).optional(),
  description: shared.description,
  /* Former URL slugs of a post or page, each served as a redirect to its current URL. */
  redirectFrom: z.array(urlSlug).default([]),
  role: role.optional(),
  /* The URL slug of a post or page in place of the one its filename gives; the filename keeps its date. */
  slug: urlSlug.optional(),
});

export type FrontMatter = z.output<typeof frontMatter>;
export type RepoReference = z.output<typeof repoReference>;

export const repoEntry = z.strictObject({
  allowPrivate: z.boolean().optional(),
  description: z.string().min(1).optional(),
  published: publication,
  repo: repoSlug,
  role: role.optional(),
});

export type RepoEntry = z.output<typeof repoEntry>;

import { z } from 'zod';

import { documentCitationUrls } from './bibliography';
import type { Bibliography } from './bibliography';
import { isPublished } from './model';
import type { Model } from './model';
import type { Problem } from './problems';

/**
 * What GitHub answered for a repository or gist: `not-found` is what an anonymous or unauthorised request gets for a private repository or secret gist, so it fails like `private` does.
 */
export const visibilitySchema = z.record(z.string(), z.enum(['not-found', 'private', 'public']));

export type RepoVisibility = z.output<typeof visibilitySchema>[string];

/**
 * Asks GitHub for one `owner/name` repository's or gist's visibility, or resolves to `undefined` when no answer could be had, so one unreachable entry does not stop the rest being recorded.
 */
export type VisibilityLookup = (identifier: string) => Promise<RepoVisibility | undefined>;

/* First path segments on github.com that are not an owner, so a link under them names no repository. */
const reservedOwners = new Set(['about', 'apps', 'explore', 'features', 'login', 'marketplace', 'orgs', 'search', 'settings', 'sponsors', 'topics', 'users']);

/* A trailing full stop belongs to the sentence, not the repository name. */
const githubRepoLink = /(?<![A-Za-z0-9.-])(?:www\.)?github\.com\/([A-Za-z0-9][\w-]*)\/([\w.-]+)/giu;
const githubGistLink = /(?<![A-Za-z0-9.-])gist\.github(?:usercontent)?\.com\/(?:[A-Za-z0-9][\w-]*\/)?([0-9a-f]{20,})\b/giu;

/**
 * The repository identity the cache is keyed by: lower-case, as GitHub compares names.
 * @param slug - An `owner/name` slug in any case.
 * @returns The lower-case slug.
 */
export function visibilityKey(slug: string): string {
  return slug.toLowerCase();
}

/**
 * Every repository the published documents (listed and unlisted) name, by front matter `repos`, a `repos/` note, a github.com link in the body, or a bibliography citation in the body.
 * @param model - The content model.
 * @param bibliography - Optional merged bibliography so repos cited only by key are checked too.
 * @returns Lower-case `owner/name` to the sorted paths of the published files that name it.
 */
export function publishedRepoReferences(model: Model, bibliography?: Bibliography): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, Set<string>>();
  const add = (slug: string, file: string): void => {
    const key = visibilityKey(slug);
    found.set(key, (found.get(key) ?? new Set<string>()).add(file));
  };
  for (const doc of model.docs.filter(isPublished)) {
    for (const repo of doc.data.repos) {
      add(repo.repo, doc.path);
    }
    if (doc.kind === 'repo') {
      add(doc.slug, doc.path);
    }
    const sources = bibliography === undefined ? doc.body : [doc.body, ...documentCitationUrls(doc.body, bibliography, doc.published)].join('\n');
    for (const match of sources.matchAll(githubRepoLink)) {
      const [, owner, name] = match;
      if (owner !== undefined && name !== undefined && !reservedOwners.has(owner.toLowerCase())) {
        add(`${owner}/${name.replace(/\.+$/u, '').replace(/\.git$/u, '')}`, doc.path);
      }
    }
  }

  return new Map([...found].map(([slug, files]) => [slug, [...files].sort()]));
}

/**
 * Every GitHub gist the published documents (listed and unlisted) link to in their bodies or cited bibliography entries.
 * @param model - The content model.
 * @param bibliography - Optional merged bibliography so gists cited only by key are checked too.
 * @returns Lower-case gist id to the sorted paths of the published files that link to it.
 */
export function publishedGistReferences(model: Model, bibliography?: Bibliography): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, Set<string>>();
  for (const doc of model.docs.filter(isPublished)) {
    const sources = bibliography === undefined ? doc.body : [doc.body, ...documentCitationUrls(doc.body, bibliography, doc.published)].join('\n');
    for (const match of sources.matchAll(githubGistLink)) {
      const [, id] = match;
      if (id !== undefined) {
        const key = visibilityKey(id);
        found.set(key, (found.get(key) ?? new Set<string>()).add(doc.path));
      }
    }
  }

  return new Map([...found].map(([id, files]) => [id, [...files].sort()]));
}

/**
 * Fails every published reference to a repository that is private, cannot be found, or has no answer from GitHub.
 * @param model - The content model.
 * @param known - GitHub's answers, by lower-case slug.
 * @param bibliography - Optional merged bibliography.
 * @returns One problem per file and repository.
 */
export function checkRepoVisibility(model: Model, known: ReadonlyMap<string, RepoVisibility>, bibliography?: Bibliography): readonly Problem[] {
  const problems: Problem[] = [];
  for (const [repo, files] of publishedRepoReferences(model, bibliography)) {
    const visibility = known.get(repo);
    for (const file of files) {
      if (visibility === undefined) {
        problems.push({ file, kind: 'visibility-unknown', message: `GitHub could not be asked about ${repo}; run pnpm visibility with network access, and a token if anonymous requests are rate-limited` });
      } else if (visibility === 'private') {
        problems.push({ file, kind: 'private-repo', message: `${repo} is a private repository` });
      } else if (visibility === 'not-found') {
        problems.push({ file, kind: 'private-repo', message: `${repo} was not found on GitHub, which is what a private repository looks like` });
      }
    }
  }

  return problems;
}

/**
 * Fails every published reference to a GitHub gist that is secret (`public: false`), cannot be found, or has no answer from GitHub.
 * @param model - The content model.
 * @param known - GitHub's answers, by lower-case gist id.
 * @param bibliography - Optional merged bibliography.
 * @returns One problem per file and gist.
 */
export function checkGistVisibility(model: Model, known: ReadonlyMap<string, RepoVisibility>, bibliography?: Bibliography): readonly Problem[] {
  const problems: Problem[] = [];
  for (const [gist, files] of publishedGistReferences(model, bibliography)) {
    const visibility = known.get(gist);
    for (const file of files) {
      if (visibility === undefined) {
        problems.push({ file, kind: 'visibility-unknown', message: `GitHub could not be asked about gist ${gist}; run pnpm visibility with network access, and a token if anonymous requests are rate-limited` });
      } else if (visibility === 'private') {
        problems.push({ file, kind: 'private-gist', message: `gist ${gist} is a secret gist` });
      } else if (visibility === 'not-found') {
        problems.push({ file, kind: 'private-gist', message: `gist ${gist} was not found on GitHub, which is what a secret gist looks like` });
      }
    }
  }

  return problems;
}

/**
 * Looks up every repository the published documents name, dropping answers for repositories nothing names any more.
 * @param model - The content model.
 * @param lookup - Asks GitHub for one repository's visibility.
 * @param bibliography - Optional merged bibliography.
 * @returns The answers, sorted by slug, for `checkRepoVisibility`; a repository the lookup could not answer for is left out, which that check then names.
 */
export async function refreshVisibility(model: Model, lookup: VisibilityLookup, bibliography?: Bibliography): Promise<Record<string, RepoVisibility>> {
  const repos = [...publishedRepoReferences(model, bibliography).keys()].sort();
  const answers = await Promise.all(repos.map(async (repo) => [repo, await lookup(repo)] as const));

  return Object.fromEntries(answers.flatMap(([repo, answer]) => (answer === undefined ? [] : [[repo, answer] as const])));
}

/**
 * Looks up every GitHub gist the published documents link to.
 * @param model - The content model.
 * @param lookup - Asks GitHub for one gist's visibility.
 * @param bibliography - Optional merged bibliography.
 * @returns The answers, sorted by gist id, for `checkGistVisibility`.
 */
export async function refreshGistVisibility(model: Model, lookup: VisibilityLookup, bibliography?: Bibliography): Promise<Record<string, RepoVisibility>> {
  const gists = [...publishedGistReferences(model, bibliography).keys()].sort();
  const answers = await Promise.all(gists.map(async (gist) => [gist, await lookup(gist)] as const));

  return Object.fromEntries(answers.flatMap(([gist, answer]) => (answer === undefined ? [] : [[gist, answer] as const])));
}

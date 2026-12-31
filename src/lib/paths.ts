/* Maps a content file's repo-relative path to its kind, slug and site URL. Pure, so the loader, the link checker and the generators share one answer. */

export type Kind = 'page' | 'post' | 'repo' | 'topic';

export interface Located {
  readonly kind: Kind;
  /* Unique within its kind; a repo's slug is `owner/name`. */
  readonly slug: string;
  /* Site path with a leading and trailing slash. */
  readonly url: string;
}

const postFile = /^posts\/(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const topicFile = /^topics\/((?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const repoFile = /^repos\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9._-]+)\.md$/;
const pagesFile = /^pages\/((?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/**
 * Classifies a repo-relative markdown path.
 * @param relativePath - Forward-slash path from the repository root, such as `posts/2024-05-01-hello.md`.
 * @returns The file's kind, slug and URL, or `undefined` when the path is not content (a `README.md`, for example).
 */
export function locate(relativePath: string): Located | undefined {
  const post = postFile.exec(relativePath);
  if (post?.[2] !== undefined) {
    return { kind: 'post', slug: post[2], url: `/posts/${post[2]}/` };
  }
  const topic = topicFile.exec(relativePath);
  if (topic?.[1] !== undefined) {
    return { kind: 'topic', slug: topic[1], url: `/topics/${topic[1]}/` };
  }
  const repo = repoFile.exec(relativePath);
  if (repo?.[1] !== undefined && repo[2] !== undefined) {
    return { kind: 'repo', slug: `${repo[1]}/${repo[2]}`, url: `/repos/${repo[1]}/${repo[2]}/` };
  }
  const nested = pagesFile.exec(relativePath);
  if (nested?.[1] !== undefined) {
    return { kind: 'page', slug: nested[1], url: `/pages/${nested[1]}/` };
  }

  return undefined;
}

/**
 * The date a post's filename carries, which is the one place a post's date is spelled twice.
 * @param relativePath - Repo-relative path of a post.
 * @returns The `YYYY-MM-DD` prefix, or `undefined` for any other path.
 */
export function filenameDate(relativePath: string): string | undefined {
  return postFile.exec(relativePath)?.[1];
}

/**
 * One URL segment of a slug: lower-case ASCII letters and digits in hyphen-separated runs, so it never starts or ends with a hyphen or holds two in a row.
 */
export const slugSegment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The kinds whose URL slug a `slug` front-matter field may override. A topic's slug is the tag path it files, and a repository note's is the repository's name, so neither can be renamed apart from its file. */
export const overridableKinds: ReadonlySet<Kind> = new Set(['page', 'post']);

export interface Resolved extends Located {
  /* The slug and URL the filename alone gives, which a renamed URL redirects from. */
  readonly fileSlug: string;
  readonly fileUrl: string;
}

/**
 * Replaces the last segment of a slug, so a nested page keeps its place in the tree.
 * @param slug - A slug, possibly slash-separated.
 * @param segment - The new last segment.
 * @returns The slug with its last segment replaced.
 */
export function replaceLastSegment(slug: string, segment: string): string {
  const cut = slug.lastIndexOf('/');

  return cut === -1 ? segment : `${slug.slice(0, cut + 1)}${segment}`;
}

/**
 * The one place a content file's URL slug is decided: the filename's slug, or the `slug` front-matter override in its place. Every URL the site builds for a document comes from the slug and URL this returns, through the document in the model.
 * @param relativePath - Repo-relative path of a content file.
 * @param override - The `slug` front-matter value, a single segment that replaces the last segment of the filename slug, or `undefined`.
 * @returns The kind, the URL slug and URL, and the slug and URL the filename alone gives; `undefined` when the path is not content.
 */
export function resolveLocation(relativePath: string, override: string | undefined): Resolved | undefined {
  const located = locate(relativePath);
  if (located === undefined) {
    return undefined;
  }
  const slug = override === undefined ? located.slug : replaceLastSegment(located.slug, override);

  return { fileSlug: located.slug, fileUrl: located.url, kind: located.kind, slug, url: urlFor(located.kind, slug) };
}

/**
 * The site path of a content kind and slug, the inverse of {@link locate}.
 * @param kind - The content kind.
 * @param slug - The slug within that kind.
 * @returns Site path with a leading and trailing slash.
 */
export function urlFor(kind: Kind, slug: string): string {
  if (kind === 'page') {
    return `/pages/${slug}/`;
  }

  return `/${kind === 'repo' ? 'repos' : `${kind}s`}/${slug}/`;
}

import { siteConfig } from '../site.config';
import { bibliographyUrlKey } from './bibliography';
import type { Bibliography } from './bibliography';
import { formatDateParts, parseUpdateHeadingDate } from './citations';
import type { Doc } from './model';
import { outlineOf } from './outline';
import { sectionAnchorPrefix } from './section-anchor';

/* The GitHub accounts whose repositories and releases are the author's own work, and the one whose gists are. */
const ownRepository = new RegExp(`^/(?:${siteConfig.owners.join('|')})/[^/]+(/releases/tag/[^/]+)?$`, 'iu');
const ownGist = new RegExp(`^/${siteConfig.github}/[0-9a-f]+$`, 'iu');

/* `YYYY` alone: the shortest date a timeline cannot place, since it lays events out by month. */
const yearOnly = /^\d{4}$/u;

/** One dated thing on a timeline. */
export interface TimelineEvent {
  /* Unique among events, and the same for the same event on every page. */
  readonly id: string;
  /* `YYYY-MM-DD`, or `YYYY-MM` where only the month is known. */
  readonly date: string;
  readonly title: string;
  readonly href: string;
  /* What the event is, where it is not a post. */
  readonly kind?: 'Gist' | 'Release' | 'Repository' | 'Update' | undefined;
  /* The post's slug, on a post's own event alone. */
  readonly post?: string | undefined;
  readonly description?: string | undefined;
  readonly tags: readonly string[];
}

function dateOf(post: Doc): string {
  if (post.date === undefined) {
    throw new Error(`the post ${post.path} has no date`);
  }

  return post.date;
}

/**
 * One event for each post.
 * @param posts - Posts, already selected by `publishedPosts`.
 * @returns The events, in the posts' order.
 * @throws Error - when a post has no date, since every post's date comes from its filename.
 */
export function postEvents(posts: readonly Doc[]): readonly TimelineEvent[] {
  return posts.map((post) => ({ date: dateOf(post), description: post.data.description, href: post.url, id: post.url, post: post.slug, tags: post.data.tags, title: post.title }));
}

/**
 * One event for each `## Update, <date>` section of the posts, linking to the section.
 * @param posts - Posts, already selected by `publishedPosts`.
 * @returns The events. A heading's text after the date becomes the event's description.
 */
export function updateEvents(posts: readonly Doc[]): readonly TimelineEvent[] {
  return posts.flatMap((post) =>
    outlineOf(post.body).flatMap((heading) => {
      const parts = parseUpdateHeadingDate(heading.text);
      if (parts === undefined || parts === 'invalid') {
        return [];
      }
      const href = `${post.url}#${sectionAnchorPrefix}${heading.id}`;
      const subject = /[:—–-]\s*(.+)$/u.exec(heading.text)?.[1];

      return [{ date: formatDateParts(parts), description: subject, href, id: href, kind: 'Update' as const, tags: [], title: post.title }];
    }),
  );
}

function workKind(url: string): 'Gist' | 'Release' | 'Repository' | undefined {
  const { hostname, pathname } = new URL(url);
  if (hostname === 'gist.github.com') {
    return ownGist.test(pathname) ? 'Gist' : undefined;
  }
  const match = hostname === 'github.com' ? ownRepository.exec(pathname) : null;
  if (match === null) {
    return undefined;
  }

  return match[1] === undefined ? 'Repository' : 'Release';
}

/**
 * One event for each of the author's own repositories, releases and gists among the URLs given, at the date the bibliography attributes to it.
 * @param urls - Every external URL the published posts cite or name, in any order and with repeats.
 * @param bibliography - The merged bibliography, of which only the public view is read.
 * @returns The events, one per bibliography record. A URL with no dated record is left out.
 * @throws Error - when such a record is dated by its year alone, which a timeline of months cannot place.
 */
export function workEvents(urls: Readonly<Iterable<string>>, bibliography: Bibliography): readonly TimelineEvent[] {
  const events = new Map<string, TimelineEvent>();
  for (const url of urls) {
    const entry = bibliography.publicByUrl.get(bibliographyUrlKey(url));
    if (entry?.URL === undefined || entry.issued === undefined) {
      continue;
    }
    const kind = workKind(entry.URL);
    if (kind === undefined) {
      continue;
    }
    const date = formatDateParts(entry.issued);
    if (yearOnly.test(date)) {
      throw new Error(`${entry.URL} is dated ${date}; a timeline event needs at least its month`);
    }
    events.set(entry.id, { date, href: entry.URL, id: entry.URL, kind, tags: [], title: entry['title-short'] ?? entry.title ?? entry.URL });
  }

  return [...events.values()];
}

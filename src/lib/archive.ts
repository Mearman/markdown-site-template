import { isListed } from './model';
import type { Doc } from './model';

export type Granularity = 'year' | 'month' | 'day';

/**
 * One year, month or day that has at least one post, with the links around it. Relations are site paths into the same archive, so the structure is plain serialisable data.
 */
export interface Period {
  readonly granularity: Granularity;
  /* `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
  readonly key: string;
  /* The heading: `2026`, `December 2026` or `13 December 2026`. */
  readonly label: string;
  /* Every post in the period or below it, newest first. */
  readonly posts: readonly Doc[];
  /* The period one level up; undefined for a year. */
  readonly parent: string | undefined;
  /* The periods one level down that have posts, oldest first; empty for a day. */
  readonly children: readonly string[];
  /* The nearest earlier and later period of the same granularity that has posts, across parent boundaries. */
  readonly previous: string | undefined;
  readonly next: string | undefined;
}

export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

const childGranularity = { month: 'day', year: 'month' } as const satisfies Record<'month' | 'year', Granularity>;

const yearLength = 4;
const monthLength = 7;

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The posts every date view lays out: listed published posts only, so a draft, an unlisted post or a page never appears in the archive or the timeline.
 * @param docs - Every document in the model.
 * @returns The listed published posts, in input order.
 */
export function publishedPosts(docs: readonly Doc[]): readonly Doc[] {
  return docs.filter((doc) => isListed(doc) && doc.kind === 'post');
}

/* `/posts/<year>/` is the archive page for that year; a month or a day is two segments deeper, so no post slug reaches it. */
const yearUrlPattern = /^\/posts\/\d{4}\/$/u;

/**
 * Whether a site path is where a year's archive page is, or would be once that year has a post, so no document or redirect may claim it.
 * @param url - A site path.
 * @returns True for `/posts/<four digits>/`.
 */
export function isArchiveYearUrl(url: string): boolean {
  return yearUrlPattern.test(url);
}

/**
 * The site path of a period.
 * @param key - `YYYY`, `YYYY-MM` or `YYYY-MM-DD`.
 * @returns The path with a leading and trailing slash, such as `/posts/2026/12/`.
 */
export function periodUrl(key: string): string {
  return `/posts/${key.split('-').join('/')}/`;
}

/**
 * The heading of a period.
 * @param key - `YYYY`, `YYYY-MM` or `YYYY-MM-DD`.
 * @returns `2026`, `December 2026` or `13 December 2026`.
 */
export function periodLabel(key: string): string {
  const [year, month, day] = key.split('-');
  const name = month === undefined ? undefined : monthNames[Number(month) - 1];
  if (name === undefined) {
    return String(year);
  }

  return day === undefined ? `${name} ${String(year)}` : `${String(Number(day))} ${name} ${String(year)}`;
}

function granularityOf(key: string): Granularity {
  return key.length === yearLength ? 'year' : key.length === monthLength ? 'month' : 'day';
}

/**
 * Groups dated posts into years, months and days, keeping only periods that contain posts.
 * @param posts - Published posts; any without a date are ignored.
 * @returns Each period by its site path.
 * @throws Error - when a period's path is also a post's path, since one page cannot be both.
 */
export function buildArchive(posts: readonly Doc[]): ReadonlyMap<string, Period> {
  const membership = new Map<string, Doc[]>();
  for (const post of posts) {
    const match = post.date === undefined ? undefined : datePattern.exec(post.date);
    if (match?.[1] === undefined || match[2] === undefined) {
      continue;
    }
    for (const key of [match[1], `${match[1]}-${match[2]}`, post.date ?? '']) {
      membership.set(key, [...(membership.get(key) ?? []), post]);
    }
  }
  const taken = new Set(posts.map((post) => post.url));
  const keys = [...membership.keys()].sort();
  const archive = new Map<string, Period>();
  for (const key of keys) {
    const granularity = granularityOf(key);
    const url = periodUrl(key);
    if (taken.has(url)) {
      throw new Error(`the archive page ${url} collides with a post of the same path`);
    }
    const same = keys.filter((other) => granularityOf(other) === granularity);
    const index = same.indexOf(key);
    const previous = same[index - 1];
    const next = same[index + 1];
    archive.set(url, {
      children: granularity === 'day' ? [] : keys.filter((other) => granularityOf(other) === childGranularity[granularity] && other.startsWith(`${key}-`)).map(periodUrl),
      granularity,
      key,
      label: periodLabel(key),
      next: next === undefined ? undefined : periodUrl(next),
      parent: granularity === 'year' ? undefined : periodUrl(key.slice(0, granularity === 'month' ? yearLength : monthLength)),
      posts: [...(membership.get(key) ?? [])].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
      previous: previous === undefined ? undefined : periodUrl(previous),
    });
  }

  return archive;
}

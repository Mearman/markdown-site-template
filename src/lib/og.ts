import { siteOrigin } from './analyse';
import { topicName } from './title-case';
import { siteName } from './site-name';
import type { Site } from './site';

/** Dimensions of every social card, the 1.91:1 shape link previews expect. */
export const ogSize = { height: 630, width: 1200 } as const;

/** What a generated image shows: the page's title and, for a dated page, its date. */
export interface OgCard {
  readonly date?: string;
  readonly image?: string;
  readonly title: string;
}

/** A generated page that is not a document: its title and description. */
export interface ListingPage {
  readonly description: string;
  readonly title: string;
}

const pngExtension = '.png';
const homeName = 'index';

/**
 * The site path of the image generated for a page.
 * @param url - A site path such as `/posts/a/`, or `/` for the home page.
 * @returns A site path ending in `.png`, under `/og/`.
 */
export function ogPath(url: string): string {
  return url === '/' ? `/og/${homeName}${pngExtension}` : `/og${url.replace(/\/$/, '')}${pngExtension}`;
}

/**
 * The absolute URL of the image generated for a page.
 * @param url - A site path.
 * @returns The image URL on the canonical origin.
 */
export function ogUrl(url: string): string {
  return `${siteOrigin}${ogPath(url)}`;
}

/**
 * The route parameter segments of a page's image, as a dynamic `[...slug]` route receives them.
 * @param url - A site path.
 * @returns The segments after `/og/`.
 */
export function ogSlug(url: string): string[] {
  return ogPath(url).split('/').filter((part) => part !== '').slice(1);
}

/**
 * The page an image route's segments belong to, the inverse of {@link ogSlug}.
 * @param slug - The segments after `/og/`.
 * @returns The site path, or `undefined` when the segments do not end in `.png`.
 */
export function urlOfOgSlug(slug: readonly string[]): string | undefined {
  const last = slug.at(-1);
  if (last === undefined) {
    return undefined;
  }
  if (!last.endsWith(pngExtension)) {
    return undefined;
  }
  const parts = [...slug.slice(0, -1), last.slice(0, -pngExtension.length)];
  if (parts.length === 1 && parts[0] === homeName) {
    return '/';
  }

  return `/${parts.join('/')}/`;
}

/** The site map's title and description, which its page's heading shares with its metadata. */
export const graphListing: ListingPage = { description: 'A map of the pages, posts, topics, tags and repositories on this site and how they connect.', title: 'Graph' };

/**
 * Every generated page that is not a document and has a real listing: the home and index pages, the archive periods and the topic and tag listings.
 * @param site - The site.
 * @returns Title and description by site path. A topic or tag URL in the other space, which only redirects, is not included.
 */
export function listingPages(site: Site): Map<string, ListingPage> {
  const pages = new Map<string, ListingPage>([
    ['/', { description: siteName, title: siteName }],
    ['/graph/', graphListing],
    ['/pages/', { description: 'Every evergreen page.', title: 'Pages' }],
    ['/posts/', { description: 'Every post, newest first, grouped by year and month.', title: 'Posts' }],
    ['/tags/', { description: 'Every tag.', title: 'Tags' }],
    ['/timeline/', { description: 'Posts, their updates and the work they cite, newest first.', title: 'Timeline' }],
    ['/topics/', { description: 'Every topic.', title: 'Topics' }],
  ]);
  for (const [url, period] of site.archive) {
    pages.set(url, { description: `Posts from ${period.label}.`, title: period.label });
  }
  for (const path of site.topics.keys()) {
    pages.set(`/topics/${path}/`, { description: `Everything filed under ${path}.`, title: topicName(path, site.model.topics.get(path)?.title) });
  }
  for (const path of site.tags.keys()) {
    pages.set(`/tags/${path}/`, { description: `Everything filed under ${path}.`, title: path });
  }

  return pages;
}

/**
 * The pages that get a generated image: every published document (listed or unlisted) and every listing with real content. Ghost placeholders, unpublished pages and redirect pages are absent, so no image or title can leak a draft.
 * @param site - The site.
 * @returns Card content by site path.
 * @throws Error - when two pages would share one image path.
 */
export function ogCards(site: Site): Map<string, OgCard> {
  const cards = new Map<string, OgCard>();
  for (const [url, doc] of site.published) {
    cards.set(url, { ...(doc.data.image === undefined ? {} : { image: doc.data.image }), ...(doc.date === undefined ? {} : { date: doc.date }), title: doc.title });
  }
  for (const [url, page] of listingPages(site)) {
    if (!cards.has(url)) {
      cards.set(url, { title: page.title });
    }
  }
  const seen = new Map<string, string>();
  for (const url of cards.keys()) {
    const path = ogPath(url);
    const other = seen.get(path);
    if (other !== undefined) {
      throw new Error(`${url} and ${other} would share the image ${path}`);
    }
    seen.set(path, url);
  }

  return cards;
}

/** The title laid out for a card: its lines and the font size they are set at. */
export interface TitleLayout {
  readonly fontSize: number;
  readonly lines: readonly string[];
}

/** Font sizes tried from largest to smallest, each with the most lines it may use. */
const tiers = [
  { fontSize: 96, maxLines: 3 },
  { fontSize: 76, maxLines: 4 },
  { fontSize: 60, maxLines: 5 },
] as const;

/* Average glyph advance as a fraction of the font size, for the light weight of the site's typeface. */
const glyphWidth = 0.5;
const contentWidth = 1040;

function wrap(words: readonly string[], columns: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    let rest = word;
    while (rest.length > columns) {
      if (line !== '') {
        lines.push(line);
        line = '';
      }
      lines.push(rest.slice(0, columns));
      rest = rest.slice(columns);
    }
    const joined = line === '' ? rest : `${line} ${rest}`;
    if (joined.length > columns) {
      lines.push(line);
      line = rest;
    } else {
      line = joined;
    }
  }
  if (line !== '') {
    lines.push(line);
  }

  return lines;
}

/**
 * Lays a title out for a card: the largest font size at which it fits, wrapped greedily at word boundaries on a character budget per line. Deterministic: it depends only on the text. A title is never cut: one too long for every size is an error, which the `quality/title-length` rule keeps from happening.
 * @param title - The page title.
 * @returns The lines and font size.
 * @throws Error - when the title has more lines than the smallest size allows.
 */
export function layoutTitle(title: string): TitleLayout {
  const words = title.split(/\s+/).filter((word) => word !== '');
  for (const { fontSize, maxLines } of tiers) {
    const lines = wrap(words, Math.floor(contentWidth / (fontSize * glyphWidth)));
    if (lines.length <= maxLines) {
      return { fontSize, lines };
    }
  }
  throw new Error(`the title "${title}" fits the card at no size; shorten it`);
}

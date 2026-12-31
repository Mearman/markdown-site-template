import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { layoutTitle, ogCards, ogPath, ogSlug, ogUrl, urlOfOgSlug } from '../src/lib/og';
import { getSite } from '../src/lib/site';
import { siteOrigin } from '../src/lib/analyse';

/* The first page import loads the renderer, highlighter and citation engines. */
const coldStartMilliseconds = 60_000;
const overlongWordCount = 80;
const longTitle = 'word '.repeat(overlongWordCount);
const largestSize = 96;
/* Longer than a line at every size, and short enough to fit the card once broken. */
const overlongWordLength = 100;
const overlongWord = 'x'.repeat(overlongWordLength);
/* The smallest tier sets 60px type on a 1040px measure at half an em per glyph. */
const smallestTierColumns = 34;

const files: Readonly<Record<string, string>> = {
  'posts/2024-05-03-seen.md': '---\ntitle: Seen post\npublished: true\ntags: [alpha]\n---\nSee [the draft](2024-05-01-hidden.md).\n',
  'posts/2024-05-01-hidden.md': '---\ntitle: SECRET draft title\ntags: [alpha, beta]\n---\nBody.\n',
  'posts/2024-05-04-unlisted.md': '---\ntitle: Unlisted post\npublished: unlisted\ntags: [gamma]\n---\nBody.\n',
  'pages/about.md': '---\ntitle: About\npublished: true\n---\nAbout.\n',
};

const root = mkdtempSync(join(tmpdir(), 'og-fixture-'));

beforeAll(() => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  process.env.SITE_ROOT = root;
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
  delete process.env.SITE_ROOT;
});

describe('image addresses', () => {
  it('puts every page under /og/ with a .png name and the home page at index.png', () => {
    expect(ogPath('/')).toBe('/og/index.png');
    expect(ogPath('/posts/a/')).toBe('/og/posts/a.png');
    expect(ogPath('/topics/ai/ml/')).toBe('/og/topics/ai/ml.png');
  });

  it('builds the absolute URL on the canonical origin', () => {
    expect(ogUrl('/posts/a/')).toBe(`${siteOrigin}/og/posts/a.png`);
  });

  it('round-trips a page through its route segments', () => {
    for (const url of ['/', '/posts/a/', '/topics/ai/ml/', '/tags/x/']) {
      expect(urlOfOgSlug(ogSlug(url)), url).toBe(url);
    }
    expect(urlOfOgSlug(['posts', 'a'])).toBeUndefined();
  });
});

describe('title layout', () => {
  it('keeps a short title on one line at the largest size', () => {
    expect(layoutTitle('Posts')).toEqual({ fontSize: largestSize, lines: ['Posts'] });
  });

  it('wraps at word boundaries and shrinks before truncating', () => {
    const { fontSize, lines } = layoutTitle('A fairly long title that needs more than three lines at the largest size to fit');
    expect(fontSize).toBeLessThan(largestSize);
    expect(lines.join(' ')).toBe('A fairly long title that needs more than three lines at the largest size to fit');
  });

  it('refuses a title that fits at no size rather than cutting it', () => {
    expect(() => layoutTitle(longTitle)).toThrow(/fits the card at no size/);
  });

  it('breaks a word longer than a line rather than overflowing', () => {
    const { lines } = layoutTitle(overlongWord);
    expect(lines.every((line) => line.length <= smallestTierColumns)).toBe(true);
  });

  it('is deterministic', () => {
    expect(layoutTitle(overlongWord)).toEqual(layoutTitle(overlongWord));
  });
});

describe('which pages get an image', () => {
  it('gives published documents and real listings a card, with the post date', () => {
    const cards = ogCards(getSite());
    expect(cards.get('/posts/seen/')).toEqual({ date: '2024-05-03', title: 'Seen post' });
    expect(cards.get('/posts/unlisted/')).toEqual({ date: '2024-05-04', title: 'Unlisted post' });
    expect(cards.get('/pages/about/')).toEqual({ title: 'About' });
    for (const url of ['/', '/posts/', '/topics/', '/tags/', '/tags/alpha/', '/posts/2024/']) {
      expect(cards.has(url), url).toBe(true);
    }
    expect(cards.has('/tags/gamma/')).toBe(false);
    expect(cards.has('/posts/2024/05/04/')).toBe(false);
  });

  it('gives an unpublished page and its ghost placeholder no card and no title anywhere', () => {
    const site = getSite();
    const cards = ogCards(site);
    expect(site.ghosts.has('/posts/hidden/')).toBe(true);
    expect(cards.has('/posts/hidden/')).toBe(false);
    expect(JSON.stringify([...cards])).not.toContain('SECRET');
    /* A tag only the draft carries lists nothing published, so it has no listing and no card. */
    expect(cards.has('/tags/beta/')).toBe(false);
  });
});

describe('page metadata', () => {
  it('points a published page at its image on both card kinds', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: ['posts', 'seen'] }) });
    expect(meta.openGraph?.images).toEqual([{ alt: 'Seen post', height: 630, url: `${siteOrigin}/og/posts/seen.png`, width: 1200 }]);
    expect(meta.twitter?.images).toEqual([`${siteOrigin}/og/posts/seen.png`]);
  }, coldStartMilliseconds);

  it('gives an unlisted page its image along with noindex, nofollow robots metadata', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: ['posts', 'unlisted'] }) });
    expect(meta.robots).toEqual({ follow: false, index: false });
    expect(meta.openGraph?.images).toEqual([{ alt: 'Unlisted post', height: 630, url: `${siteOrigin}/og/posts/unlisted.png`, width: 1200 }]);
    expect(meta.twitter?.images).toEqual([`${siteOrigin}/og/posts/unlisted.png`]);
  }, coldStartMilliseconds);

  it('carries no image and no draft title on a ghost page', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const meta = await generateMetadata({ params: Promise.resolve({ slug: ['posts', 'hidden'] }) });
    expect(meta.openGraph).not.toHaveProperty('images');
    expect(meta.twitter).not.toHaveProperty('images');
    expect(JSON.stringify(meta)).not.toContain('SECRET');
  }, coldStartMilliseconds);

  it('gives every card page an image, so no listing is left without one', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const metas = await Promise.all([...ogCards(getSite()).keys()].map(async (url) => ({ meta: await generateMetadata({ params: Promise.resolve({ slug: url.split('/').filter((part) => part !== '') }) }), url })));
    for (const { meta, url } of metas) {
      expect(meta.twitter?.images, url).toEqual([ogUrl(url)]);
    }
  }, coldStartMilliseconds);
});

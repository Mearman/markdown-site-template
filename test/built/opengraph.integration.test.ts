import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ogCards, ogSize, ogUrl } from '../../src/lib/og';
import { siteOrigin } from '../../src/lib/analyse';
import { isPublished } from '../../src/lib/model';
import { getSite } from '../../src/lib/site';

const out = join(process.cwd(), 'out');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const widthOffset = 16;
const heightOffset = 20;

function html(url: string): string {
  return readFileSync(join(out, url, 'index.html'), 'utf8');
}

/** The `content` of the first meta tag with the given property or name, or `undefined`. */
function meta(page: string, key: string): string | undefined {
  const tag = [...page.matchAll(/<meta\b[^>]*>/g)].map((match) => match[0]).find((candidate) => candidate.includes(`property="${key}"`) || candidate.includes(`name="${key}"`));

  return tag === undefined ? undefined : /content="([^"]*)"/.exec(tag)?.[1];
}

/** The file an absolute image URL on the site's origin points at, in `out/`. */
function fileOf(imageUrl: string): string {
  expect(imageUrl.startsWith(`${siteOrigin}/`)).toBe(true);

  return join(out, imageUrl.slice(siteOrigin.length));
}

describe('generated OpenGraph images in the built output', () => {
  const site = getSite();
  const cards = ogCards(site);

  it('has cards to check, so the checks below are not vacuous', () => {
    expect(site.published.size).toBeGreaterThan(0);
    expect(cards.size).toBeGreaterThan(site.published.size);
  });

  it('tags every page that has a card with og:image and twitter:image, each a PNG of the right size in out/', () => {
    for (const url of cards.keys()) {
      const page = html(url);
      for (const key of ['og:image', 'twitter:image']) {
        expect(meta(page, key), `${url} ${key}`).toBe(ogUrl(url));
      }
      expect(meta(page, 'og:image:width'), url).toBe(String(ogSize.width));
      expect(meta(page, 'og:image:height'), url).toBe(String(ogSize.height));
      const bytes = readFileSync(fileOf(ogUrl(url)));
      expect(bytes.subarray(0, pngSignature.length).equals(pngSignature), url).toBe(true);
      expect(bytes.readUInt32BE(widthOffset), url).toBe(ogSize.width);
      expect(bytes.readUInt32BE(heightOffset), url).toBe(ogSize.height);
    }
  });

  it('gives ghost placeholders, redirect pages and unpublished pages no image tag and no image file', () => {
    for (const url of site.ghosts.keys()) {
      const page = html(url);
      expect(meta(page, 'og:image'), url).toBeUndefined();
      expect(meta(page, 'twitter:image'), url).toBeUndefined();
      expect(existsSync(fileOf(ogUrl(url))), url).toBe(false);
    }
    for (const doc of site.model.docs.filter((candidate) => !isPublished(candidate))) {
      expect(existsSync(fileOf(ogUrl(doc.url))), doc.url).toBe(false);
    }
  });

  it('leaves no unpublished title in any generated image name or listing of cards', () => {
    const unpublished = site.model.docs.filter((doc) => !isPublished(doc)).map((doc) => doc.title);
    const titles = JSON.stringify([...cards.values()]);
    for (const title of unpublished) {
      expect(titles).not.toContain(title);
    }
  });
});

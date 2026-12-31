import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { siteOrigin } from '../../src/lib/analyse';
import { isListed } from '../../src/lib/model';
import { ogPath } from '../../src/lib/og';
import { getSite } from '../../src/lib/site';

const out = join(process.cwd(), 'out');

function html(url: string): string {
  return readFileSync(join(out, url, 'index.html'), 'utf8');
}

function canonical(page: string): string | undefined {
  const tag = [...page.matchAll(/<link\b[^>]*>/g)].map((match) => match[0]).find((candidate) => candidate.includes('rel="canonical"'));

  return tag === undefined ? undefined : /href="([^"]*)"/.exec(tag)?.[1];
}

/* The fixture test in test/slug-redirect.unit.test.ts proves the same behaviour on a site that has overrides; this one holds the real build to it for every override and former URL the content declares. */
describe('URL slugs in the built output', () => {
  const site = getSite();

  it('serves every published post and page at the URL its slug gives, with that URL as canonical and its image beside it', () => {
    const documents = [...site.published.values()].filter((doc) => doc.kind === 'post' || doc.kind === 'page');

    expect(documents.length).toBeGreaterThan(0);
    for (const doc of documents) {
      expect(canonical(html(doc.url)), doc.path).toBe(`${siteOrigin}${doc.url}`);
      expect(existsSync(join(out, ogPath(doc.url))), doc.path).toBe(true);
    }
  });

  it('serves every former URL as a redirect to the current one, with no image and no index entry of its own', () => {
    for (const [former, doc] of site.redirects) {
      const page = html(former);

      expect(page, former).toMatch(new RegExp(`<meta content="0;url=${doc.url}" http-equiv="refresh"/>`, 'u'));
      expect(canonical(page), former).toBe(`${siteOrigin}${doc.url}`);
      expect(page, former).toMatch(/<meta name="robots" content="noindex, ?nofollow"\/>/u);
      expect(page, former).not.toContain('data-pagefind-body');
      expect(existsSync(join(out, ogPath(former))), former).toBe(false);
    }
  });

  it('draws every listed overridden document in the graph at its override, and never at its filename URL', () => {
    const urls = new Set(site.graph.nodes.map((node) => node.url));
    for (const doc of [...site.published.values()].filter(isListed)) {
      if (doc.slug !== doc.fileSlug) {
        expect(urls.has(doc.url), doc.path).toBe(true);
      }
    }
    for (const former of site.redirects.keys()) {
      expect(urls.has(former), former).toBe(false);
    }
  });
});

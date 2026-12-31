import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { siteOrigin } from '../../src/lib/analyse';
import { isListed } from '../../src/lib/model';
import { ogPath } from '../../src/lib/og';
import { replaceLastSegment, urlFor } from '../../src/lib/paths';
import { getSite } from '../../src/lib/site';
import { searchBuiltSite } from '../support/pagefind-node';

const out = join(process.cwd(), 'out');

function html(url: string): string {
  return readFileSync(join(out, url, 'index.html'), 'utf8');
}

function canonical(page: string): string | undefined {
  const tag = [...page.matchAll(/<link\b[^>]*>/gu)].map((match) => match[0]).find((candidate) => candidate.includes('rel="canonical"'));

  return tag === undefined ? undefined : /href="([^"]*)"/u.exec(tag)?.[1];
}

/* The test/alias-front-matter and test/slug-redirect unit tests prove aliases on fixtures; this one holds the real build and its real search index to every alias the published content declares. */
describe('aliases in the built output', () => {
  const site = getSite();
  const aliased = [...site.published.values()].flatMap((doc) => doc.aliases.map((alias) => ({ alias, doc })));
  const urlOf = ({ fileSlug, kind }: (typeof aliased)[number]['doc'], slug: string): string => urlFor(kind, replaceLastSegment(fileSlug, slug));

  it('serves each alias slug beside its page as a redirect to it, canonical there, not indexed and with no image', () => {
    for (const { alias, doc } of aliased) {
      const url = urlOf(doc, alias.slug);
      const page = html(url);

      expect(page, url).toMatch(new RegExp(`<meta content="0;url=${doc.url}" http-equiv="refresh"/>`, 'u'));
      expect(canonical(page), url).toBe(`${siteOrigin}${doc.url}`);
      expect(page, url).toMatch(/<meta name="robots" content="noindex, ?nofollow"\/>/u);
      expect(page, url).not.toContain('data-pagefind-body');
      expect(existsSync(join(out, ogPath(url))), url).toBe(false);
    }
  });

  it.each([
    ['title-cased', 'title'],
    ['kebab-cased', 'slug'],
  ] as const)('gives the page as the best search result for each listed alias in its %s form', async (_label, form) => {
    /* The best result, not any result: a query with no exact match still lists pages holding a word it starts with, so a common first word lists the page without its alias. */
    const listedAliased = aliased.filter(({ doc }) => isListed(doc));
    const results = await searchBuiltSite(out, listedAliased.map(({ alias }) => alias[form]));
    for (const { alias, doc } of listedAliased) {
      expect(results.get(alias[form])?.[0], alias[form]).toBe(doc.url);
    }
    const unlistedAliased = aliased.filter(({ doc }) => !isListed(doc));
    if (unlistedAliased.length > 0) {
      const unlistedResults = await searchBuiltSite(out, unlistedAliased.map(({ alias }) => alias[form]));
      for (const { alias, doc } of unlistedAliased) {
        expect(unlistedResults.get(alias[form]) ?? [], alias[form]).not.toContain(doc.url);
      }
    }
  });

  it('leaves every alias URL out of the graph', () => {
    const graphUrls = new Set(site.graph.nodes.map((node) => node.url));
    for (const { alias, doc } of aliased) {
      expect(graphUrls.has(urlOf(doc, alias.slug)), alias.slug).toBe(false);
    }
  });
});

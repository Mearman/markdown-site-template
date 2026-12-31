import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { isListed } from '../../src/lib/model';
import { searchFromPath, searchRedirectMarker, searchUrl } from '../../src/lib/search-path';
import { getSite } from '../../src/lib/site';
import { redirectScriptTarget } from '../support/search-redirect';
import { searchBuiltSite } from '../support/pagefind-node';

const out = join(process.cwd(), 'out');
const site = getSite();

/* The fewest words in a slug for removing the last to leave a query that names the post. */
const minimumSlugWords = 3;

/* The built HTML files, as paths relative to the output directory. */
function htmlFiles(directory = ''): readonly string[] {
  return readdirSync(join(out, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '_next' || entry.name === 'pagefind' ? [] : htmlFiles(path);
    }

    return entry.name.endsWith('.html') ? [path] : [];
  });
}

/* The inline script of a built page that carries the search redirect, as the browser would run it: the built code, minified as the build wrote it. */
function redirectScriptOf(page: string): string | undefined {
  /* Only the executable tag counts: every page also holds the 404 page's tree, as text, in its Next.js payload. */
  const tag = `<script>${searchRedirectMarker}`;
  const at = page.indexOf(tag);
  if (at === -1) {
    return undefined;
  }
  const start = at + '<script>'.length;

  return page.slice(start, page.indexOf('</script>', start));
}

describe('the 404 page', () => {
  const page = readFileSync(join(out, '404.html'), 'utf8');
  const script = redirectScriptOf(page);

  it('carries the redirect script, and as built it sends addresses where the source derivation says', () => {
    expect(script).toBeDefined();
    for (const path of ['/posts/agent-file-cannot', '/nothing-here', '/posts/', '/topics/caf%C3%A9-x', '/posts/100%-sure', '/']) {
      expect(redirectScriptTarget(path, script), path).toBe(searchUrl(searchFromPath(path)));
    }
    expect(redirectScriptTarget('/search/', script)).toBeUndefined();
  });

  it('reads without scripts: a message, a link to the search page and a plain GET form to it', () => {
    expect(page).toContain('Page not found');
    expect(page).toMatch(/<a [^>]*href="\/search\/"/u);
    expect(page).toMatch(/<form [^>]*action="\/search\/"[^>]*method="get"|<form [^>]*method="get"[^>]*action="\/search\/"/u);
    expect(page).toMatch(/<input [^>]*name="q"/u);
  });

  it('is, with the two copies Next.js writes of the not-found page, the only page with the redirect script, so no page that exists is captured', () => {
    const carriers = htmlFiles().filter((file) => redirectScriptOf(readFileSync(join(out, file), 'utf8')) !== undefined);

    expect([...carriers].sort()).toEqual(['404.html', '404/index.html', '_not-found/index.html']);
  });

  it('has a page at every published address, redirect and not-written-yet page, so the server never falls back to it for one', () => {
    for (const url of [...site.published.keys(), ...site.redirects.keys(), ...site.ghosts.keys(), ...site.archive.keys(), '/search/']) {
      expect(existsSync(join(out, url, 'index.html')), url).toBe(true);
    }
  });
});

describe('the search page', () => {
  const page = readFileSync(join(out, 'search/index.html'), 'utf8');

  it('is built with a form, is not indexed and is not in the search index itself', () => {
    expect(page).toMatch(/<input [^>]*name="q"/u);
    expect(page).toMatch(/<form [^>]*action="\/search\/"/u);
    expect(page).toMatch(/<meta name="robots" content="noindex, ?nofollow"\/>/u);
    expect(page).not.toContain('data-pagefind-body');
  });
});

describe('searching for the words of an unknown address', () => {
  const posts = [...site.published.values()].filter((doc) => doc.kind === 'post' && isListed(doc) && doc.slug.split('-').length >= minimumSlugWords);

  it('has posts with multi-word slugs to try', () => {
    expect(posts.length).toBeGreaterThan(0);
  });

  it('finds the post for its slug with the last word removed', async () => {
    const queries = new Map(posts.map((doc) => [doc, searchFromPath(`/posts/${doc.slug.split('-').slice(0, -1).join('-')}`).query] as const));
    const results = await searchBuiltSite(out, [...queries.values()]);
    for (const [doc, query] of queries) {
      expect(results.get(query), `${doc.url} for "${query}"`).toContain(doc.url);
    }
  });

});

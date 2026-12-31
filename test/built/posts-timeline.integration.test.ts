import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { publishedPosts } from '../../src/lib/archive';
import { isListed } from '../../src/lib/model';
import { getSite } from '../../src/lib/site';
import { timelineUrl } from '../../src/lib/timeline';

const out = join(process.cwd(), 'out');
const postsUrl = '/posts/';
const page = readFileSync(join(out, postsUrl, 'index.html'), 'utf8');

/* A real calendar date, year-month or year: the forms a timeline's time elements use. */
function validDatetime(value: string): boolean {
  if (/^\d{4}$/.test(value)) {
    return true;
  }
  const full = /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value;

  return /^\d{4}-\d{2}-\d{2}$/.test(full) && new Date(`${full}T00:00:00Z`).toISOString().startsWith(full);
}

describe('posts page timeline in the built output', () => {
  const site = getSite();

  it('lists every published post exactly once, newest first, and nothing else', () => {
    const listed = [...page.matchAll(/<article><h4[^>]*><a [^>]*href="([^"]+)"/g)].map((match) => match[1]);
    const expected = [...publishedPosts(site.model.docs)].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.slug.localeCompare(b.slug)).map((doc) => doc.url);

    expect(listed.length).toBeGreaterThan(0);
    expect(listed).toEqual(expected);
  });

  it('reveals no draft, unlisted post or not-written-yet page', () => {
    for (const doc of site.model.docs.filter((d) => !isListed(d))) {
      expect(page, doc.path).not.toContain(`href="${doc.url}"`);
    }
    for (const url of site.ghosts.keys()) {
      expect(page, url).not.toContain(`href="${url}"`);
    }
  });

  it('gives every time element a valid datetime', () => {
    const values = [...page.matchAll(/<time\b[^>]*datetime="([^"]*)"/gi)].map((match) => match[1] ?? '');

    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      expect(validDatetime(value), value).toBe(true);
    }
  });

  it('is linked from the site navigation on its own page and on another', () => {
    const home = readFileSync(join(out, 'index.html'), 'utf8');

    expect(page).toContain(`href="${postsUrl}"`);
    expect(home).toContain(`href="${postsUrl}"`);
  });

  it('has a list of the evergreen pages linked from the navigation, holding every listed page', () => {
    const list = readFileSync(join(out, 'pages', 'index.html'), 'utf8');
    const listed = site.model.docs.filter((doc) => isListed(doc) && doc.kind === 'page');

    expect(listed.length).toBeGreaterThan(0);
    for (const doc of listed) {
      expect(list).toContain(`href="${doc.url}"`);
    }
    expect(page).toContain('href="/pages/"');
  });

  it('is in the search index as the posts page', () => {
    expect(page).toContain('data-pagefind-body=""');
    expect(page).toContain('data-pagefind-meta="kind:posts"');
  });

  it('holds posts alone, with none of the introduction or short list, so it is the timeline filtered to posts', () => {
    expect(page).not.toContain('data-later');
    expect(page).not.toContain('replaceState');
    expect(page).not.toContain('Events by year');
  });

  it('has its posts on the timeline of every event, under the same view-transition names', () => {
    const all = readFileSync(join(out, timelineUrl, 'index.html'), 'utf8');
    const names = (html: string): string[] => [...html.matchAll(/view-transition-name:(post-[a-z0-9-]+)/g)].map((match) => match[1] ?? '');

    expect(names(all)).toEqual(names(page));
    expect(new Set(names(page)).size).toBe(names(page).length);
  });
});

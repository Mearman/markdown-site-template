import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const posts = join(process.cwd(), 'out', 'posts');

function html(...segments: readonly string[]): string {
  return readFileSync(join(posts, ...segments, 'index.html'), 'utf8');
}

const years = readdirSync(posts).filter((name) => /^\d{4}$/.test(name));

describe('date archive in the built output', () => {
  it('has a page for every year that has posts, and links each post date to its year, month and day', () => {
    expect(years.length).toBeGreaterThan(0);
    const [year] = years;
    const month = readdirSync(join(posts, year ?? '')).find((name) => /^\d{2}$/.test(name)) ?? '';
    const day = readdirSync(join(posts, year ?? '', month)).find((name) => /^\d{2}$/.test(name)) ?? '';
    const dayPage = html(year ?? '', month, day);
    const slug = /href="\/posts\/([a-z0-9-]+)\/"/.exec(dayPage)?.[1];

    expect(slug).toBeDefined();
    const post = html(slug ?? '');

    for (const url of [`/posts/${String(year)}/`, `/posts/${String(year)}/${month}/`, `/posts/${String(year)}/${month}/${day}/`]) {
      expect(post, url).toContain(`href="${url}"`);
      expect(existsSync(join(process.cwd(), 'out', url, 'index.html')), url).toBe(true);
    }
  });

  it('lists a year\'s months and links to its neighbours that have posts, with no link to an empty period', () => {
    const sorted = [...years].sort();

    for (const [index, year] of sorted.entries()) {
      const page = html(year);
      const previous = sorted[index - 1];
      const next = sorted[index + 1];

      expect(page, year).toMatch(/href="\/posts\/\d{4}\/\d{2}\/"/);
      expect(page.includes(previous === undefined ? 'Previous:' : `href="/posts/${previous}/"`), year).toBe(previous !== undefined);
      expect(page.includes(next === undefined ? 'Next:' : `href="/posts/${next}/"`), year).toBe(next !== undefined);
    }
  });
});

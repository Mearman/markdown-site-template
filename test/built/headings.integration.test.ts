import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { out } from '../support/built-css';

function htmlFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const absolute = join(directory, entry);
    if (statSync(absolute).isDirectory()) {
      return htmlFiles(absolute);
    }

    return absolute.endsWith('.html') ? [absolute] : [];
  });
}

const pages = htmlFiles(out).map((file) => ({ html: readFileSync(file, 'utf8'), url: file.slice(out.length) }));

/**
 * The text of every level-one heading in a page.
 * @param html - The page.
 * @returns Each heading's text, tags removed and whitespace trimmed.
 */
function levelOneHeadings(html: string): string[] {
  return [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((match) => (match[1] ?? '').replaceAll(/<[^>]*>/g, '').trim());
}

describe('headings in the built output', () => {
  it('reads every generated page kind, so a missing kind fails instead of passing vacuously', () => {
    const urls = pages.map((page) => page.url);
    for (const kind of ['/graph/index.html', '/404.html', '/topics/index.html', '/tags/index.html', '/posts/index.html']) {
      expect(urls).toContain(kind);
    }
  });

  it('gives every page exactly one level-one heading with text, the graph and the error and placeholder pages included', () => {
    const missing = pages.filter((page) => {
      const headings = levelOneHeadings(page.html);

      return headings.length !== 1 || headings[0] === '';
    });
    expect(missing.map((page) => `${page.url}: ${JSON.stringify(levelOneHeadings(page.html))}`)).toEqual([]);
  });

  it('names the graph page in its heading as its metadata title does', () => {
    const graph = pages.find((page) => page.url === '/graph/index.html')?.html ?? '';
    const title = /<title>([^<]*)<\/title>/.exec(graph)?.[1] ?? '';
    const [heading] = levelOneHeadings(graph);
    expect(heading).toBeDefined();
    expect(title).toContain(heading);
  });
});

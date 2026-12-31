import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { z } from 'zod';

import { heroAttribute, siteName } from '../../src/lib/site-name';

const out = join(process.cwd(), 'out');

function htmlFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const absolute = join(directory, entry);

    return statSync(absolute).isDirectory() ? htmlFiles(absolute) : absolute.endsWith('.html') ? [absolute] : [];
  });
}

function page(path: string): string {
  return readFileSync(join(out, path, 'index.html'), 'utf8');
}

/** The header link that holds the site name, as it appears in the exported HTML. */
function headerName(html: string): string {
  const header = /<header[^>]*>([\s\S]*?)<\/header>/.exec(html)?.[1] ?? '';

  return header;
}

describe('site name in the built output', () => {
  it('puts the name in a header link home on every kind of page, with no script needed', () => {
    for (const path of ['.', 'posts', 'graph']) {
      const header = headerName(page(path));

      expect(header, path).toContain('href="/"');
      expect(header, path).toContain(siteName);
    }
  });

  it('marks the heading the header name covers, on the home and timeline pages alone', () => {
    for (const path of ['.', 'timeline']) {
      expect(page(path), path).toContain(`${heroAttribute}=""`);
    }
    for (const path of ['posts', 'graph']) {
      expect(page(path), path).not.toContain(heroAttribute);
    }
  });

  it('links between pages with plain anchors, so each move is a document navigation the browser can animate', () => {
    const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(page('.'))?.[1] ?? '';

    expect(nav).toContain('href="/posts/"');
    expect(nav).not.toContain('data-prefetch');
  });
});

describe('theme control in the built output', () => {
  it('puts the control in the header on every kind of page, starting at auto', () => {
    for (const path of ['.', 'posts', 'graph']) {
      expect(headerName(page(path)), path).toMatch(/<button[^>]*aria-label="Theme: auto\. Switch to black\."/);
    }
  });

  it('shows an icon beside each of the five mode names', () => {
    const button = /<button[^>]*aria-label="Theme:[\s\S]*?<\/button>/.exec(page('.'))?.[0] ?? '';

    for (const mode of ['auto', 'black', 'dark', 'light', 'white']) {
      expect(button, mode).toMatch(new RegExp(`data-mode="${mode}"[^>]*><svg[\\s\\S]*?</svg><span[^>]*>${mode}</span></span>`));
    }
  });

  it('keeps the labels of all modes in the one grid cell, so the control is as wide as its widest label in every mode', () => {
    const css = readdirSync(join(out, '_next', 'static', 'css')).filter((file) => file.endsWith('.css')).map((file) => readFileSync(join(out, '_next', 'static', 'css', file), 'utf8')).join('\n');

    expect(css).toMatch(/display:inline-grid/);
    expect(css).toMatch(/grid-area:1\s*\/\s*1/);
    expect(css).not.toMatch(/\[data-mode=[^}]*display:none/);
  });

  it('sets the stored theme from a script in the head, ahead of any content', () => {
    const html = page('.');
    const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';

    expect(head).toContain('data-theme-mode');
    expect(head).toContain('site-theme-mode');
  });
});

describe('search in the built output', () => {
  it('puts a labelled search field in the header on every kind of page, between the name and the theme control', () => {
    for (const path of ['.', 'posts', 'graph']) {
      const header = headerName(page(path));
      const name = header.indexOf(siteName);
      const search = header.indexOf('aria-label="Search the site"');
      const theme = header.indexOf('aria-label="Theme:');

      expect(name, path).toBeGreaterThanOrEqual(0);
      expect(search, path).toBeGreaterThan(name);
      expect(theme, path).toBeGreaterThan(search);
    }
  });

  it('indexes exactly the pages that carry a body to search, each with its kind', () => {
    const entry: unknown = JSON.parse(readFileSync(join(out, 'pagefind', 'pagefind-entry.json'), 'utf8'));
    const { languages } = z.object({ languages: z.record(z.string(), z.object({ page_count: z.number() })) }).parse(entry);
    const indexed = Object.values(languages).reduce((total, language) => total + language.page_count, 0);
    const bodies = htmlFiles(out).filter((file) => readFileSync(file, 'utf8').includes('data-pagefind-body'));

    expect(bodies.length).toBeGreaterThan(0);
    expect(indexed).toBe(bodies.length);
    for (const file of bodies) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/data-pagefind-meta="kind:(post|page|repo|topic|tag|posts)"/u);
    }
  });
});

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'out');

function htmlFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const absolute = join(directory, entry);
    if (statSync(absolute).isDirectory()) {
      return htmlFiles(absolute);
    }

    return absolute.endsWith('.html') ? [absolute] : [];
  });
}

function pageUrl(file: string): string {
  const relative = file.slice(root.length).replaceAll('\\', '/').replace(/index\.html$/, '');

  return relative.endsWith('.html') ? relative : relative;
}

function attributeValues(html: string, attribute: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${attribute}="([^"]*)"`, 'g'))].map((match) => match[1] ?? '');
}

function exists(path: string): boolean {
  const target = path.endsWith('/') ? `${path}index.html` : path;

  return existsSync(join(root, target)) || existsSync(join(root, `${target}.html`));
}

function ids(html: string): Set<string> {
  return new Set(attributeValues(html, 'id'));
}

describe('built output', () => {
  it('exists, so a missing build fails instead of passing vacuously', () => {
    expect(existsSync(root)).toBe(true);
    expect(htmlFiles(root).length).toBeGreaterThan(0);
  });

  it('resolves every internal href, src and fragment to a file or id in out/', () => {
    const broken: string[] = [];
    const pages = new Map(htmlFiles(root).map((file) => [file, readFileSync(file, 'utf8')]));
    const idsByUrl = new Map([...pages].map(([file, html]) => [pageUrl(file), ids(html)]));
    for (const [file, html] of pages) {
      const here = pageUrl(file);
      for (const value of [...attributeValues(html, 'href'), ...attributeValues(html, 'src')]) {
        if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(value) || value === '') {
          continue;
        }
        const [beforeFragment = '', fragment] = value.split('#', 2);
        /* Next appends a cache-busting `?hash` to its generated icon URL; the file on disk has no query. */
        const [pathPart = ''] = beforeFragment.split('?', 1);
        const path = decodeURIComponent(pathPart === '' ? here : pathPart.startsWith('/') ? pathPart : posix.join(here, pathPart));
        if (!exists(path)) {
          broken.push(`${here}: ${value} is not in out/`);
        } else if (fragment !== undefined && fragment !== '') {
          const target = idsByUrl.get(path.endsWith('/') ? path : `${path}/`) ?? idsByUrl.get(path);
          if (target !== undefined && !target.has(fragment)) {
            broken.push(`${here}: #${fragment} not found in ${path}`);
          }
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('gives every page except the 404 complete OpenGraph and Twitter tags with a unique og:url', () => {
    const problems: string[] = [];
    const urls = new Map<string, string>();
    for (const file of htmlFiles(root)) {
      const here = pageUrl(file);
      if (here === '/404.html' || here === '/404/' || here.startsWith('/_not-found')) {
        continue;
      }
      const html = readFileSync(file, 'utf8');
      for (const property of ['og:title', 'og:description', 'og:type', 'og:url', 'twitter:card']) {
        if (!new RegExp(`<meta[^>]+(?:property|name)="${property}"`).test(html)) {
          problems.push(`${here}: missing ${property}`);
        }
      }
      const url = /<meta property="og:url" content="([^"]*)"/.exec(html)?.[1];
      if (url !== undefined) {
        const clash = urls.get(url);
        if (clash !== undefined) {
          problems.push(`${here} and ${clash} share og:url ${url}`);
        }
        urls.set(url, here);
      }
    }
    expect(problems).toEqual([]);
  });
});

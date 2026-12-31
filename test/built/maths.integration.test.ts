import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), 'out');

/* The text of every stylesheet a built page links. */
function stylesheets(html: string): string {
  return [...html.matchAll(/href="(\/_next\/static\/[^"]+\.css)"/gu)].map((match) => readFileSync(join(root, match[1] ?? ''), 'utf8')).join('');
}

describe('built equations', () => {
  it('load the KaTeX stylesheet, without which each equation is printed twice', () => {
    const pages = readdirSync(root, { encoding: 'utf8', recursive: true })
      .filter((path) => path.endsWith('index.html') && existsSync(join(root, path)))
      .map((path) => ({ html: readFileSync(join(root, path), 'utf8'), path }))
      .filter(({ html }) => html.includes('class="katex"'));

    expect(pages.length).toBeGreaterThan(0);
    expect(pages.filter(({ html }) => !stylesheets(html).includes('.katex-mathml')).map(({ path }) => path)).toEqual([]);
  });
});

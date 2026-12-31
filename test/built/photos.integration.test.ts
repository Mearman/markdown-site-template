import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const posts = join(process.cwd(), 'out', 'posts');
const pages = readdirSync(posts, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !/^\d{4}$/.test(entry.name))
  .map((entry) => readFileSync(join(posts, entry.name, 'index.html'), 'utf8'));
const images = pages.flatMap((page) => [...page.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]));

describe('Google Photos embeds in the built output', () => {
  it('never leaves the share link as an image source', () => {
    expect(images.filter((tag) => /src="https:\/\/photos\.(?:app\.goo\.gl|google\.com)\//.test(tag))).toEqual([]);
  });

  it('gives every embedded picture alt text, its dimensions, narrower sources and lazy loading', () => {
    const embedded = images.filter((tag) => tag.includes('googleusercontent.com'));
    for (const tag of embedded) {
      expect(tag).toMatch(/alt="[^"]+"/);
      expect(tag).toMatch(/width="\d+"/);
      expect(tag).toMatch(/height="\d+"/);
      expect(tag).toMatch(/srcset="[^"]+ \d+w/);
      expect(tag).toContain('loading="lazy"');
      expect(tag).toContain('referrerpolicy="no-referrer"');
    }
  });

  it('keeps a picture in proportion when the column is narrower than it, by letting its height follow its width', () => {
    const css = join(process.cwd(), 'out', '_next', 'static', 'css');
    const rules = readdirSync(css)
      .filter((name) => name.endsWith('.css'))
      .map((name) => readFileSync(join(css, name), 'utf8'))
      .join('\n');
    expect(rules).toMatch(/article img\{[^}]*height:auto/);
    expect(rules).toMatch(/article img\{[^}]*max-width:100%/);
  });
});

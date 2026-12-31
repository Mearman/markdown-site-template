import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const out = join(process.cwd(), 'out');
const css = readdirSync(join(out, '_next', 'static', 'css'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(join(out, '_next', 'static', 'css', file), 'utf8'))
  .join('\n');
const posts = readdirSync(join(out, 'posts')).filter((name) => !/^\d+$/.test(name) && existsSync(join(out, 'posts', name, 'index.html')));
const pages = posts.map((name) => readFileSync(join(out, 'posts', name, 'index.html'), 'utf8')).filter((html) => html.includes('<article'));

describe('section headings in the built output', () => {
  it('pins each section heading under the sticky title, at the title height the page measures', () => {
    expect(css).toMatch(/article h2,\s*article h3,\s*article h4\{[^}]*position:sticky/);
    expect(css).toMatch(/article h2,\s*article h3,\s*article h4\{[^}]*top:calc\(3\.5rem \+ var\(--sticky-title-height/);
  });

  it('clears both pinned headings when following a citation or returning to any occurrence', () => {
    for (const target of ['a[data-footnote-ref]', 'section.footnotes li[id]']) {
      const rule = css.split('}').find((block) => block.includes(target) && block.includes('scroll-margin-top:'));
      expect(rule).toContain('var(--sticky-title-height');
      expect(rule).toContain('var(--sticky-section-height');
    }
  });

  it('draws the minimap, and so a heading name, above the pinned title and section heading', () => {
    const layer = (pattern: Readonly<RegExp>): number => Number(pattern.exec(css)?.[1]);
    const minimap = layer(/\{bottom:0;position:fixed;right:0;top:3\.5rem;width:var\([^)]*\);z-index:(\d+)/);
    const heading = layer(/article h2,\s*article h3,\s*article h4\{[^}]*z-index:(\d+)/);
    const title = layer(/\{[^}]*position:sticky;top:3\.5rem[^}]*z-index:(\d+)/);
    expect(minimap).toBeGreaterThan(heading);
    expect(minimap).toBeGreaterThan(title);
  });

  it('can switch the pinning off while the reading position measures where each heading sits in the flow', () => {
    expect(css).toMatch(/html\[data-measuring\] article h2,\s*html\[data-measuring\] article h3,\s*html\[data-measuring\] article h4\{[^}]*position:static/);
  });

  it('marks the title the headings stick beneath, with no outline dropdown or legacy left rail on any post', () => {
    expect(pages.length).toBeGreaterThan(0);
    for (const html of pages) {
      expect(html).toContain('data-sticky-title');
      expect(html).not.toContain('data-progress-rail');
      expect(html).not.toContain('data-heading-nav');
      expect(html).not.toContain('data-heading-outline');
    }
  });
});

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { minimapTouchTarget, phoneMinimapQuery } from '../../src/lib/minimap';
import { builtCss, mediaBlocks, out } from '../support/built-css';

const css = builtCss();
const posts = readdirSync(join(out, 'posts')).filter((name) => !/^\d+$/.test(name) && existsSync(join(out, 'posts', name, 'index.html')));
const pages = posts.map((name) => readFileSync(join(out, 'posts', name, 'index.html'), 'utf8')).filter((html) => html.includes('data-css-minimap='));

describe('the minimap on a phone, in the built output', () => {
  const phone = mediaBlocks(css, phoneMinimapQuery).join('\n');

  it('renders the minimap and what a tap opens it with into the page, with no script needed', () => {
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(page).toMatch(/<nav aria-label="Outline"[^>]*><button[^>]*popover[Tt]arget="minimap-css-open"/);
      expect(page).toMatch(/id="minimap-css-open" popover="auto"/);
    }
  });

  it('keeps no gutter beside the text, the strip lying inside the page padding', () => {
    expect(phone).not.toMatch(/article:has\(>\.[\w-]+\)\{padding-right/);
  });

  it('gives the tap button the width of a touch target, however narrow the strip is drawn', () => {
    expect(css).toContain(`- ${String(minimapTouchTarget)}px))`);
  });

  it('gives the items no pointer until the strip is open where nothing hovers', () => {
    expect(css).toMatch(/@media \(hover:\s?none\)\{\.[\w-]+(?:,\s?\.[\w-]+)*\{pointer-events:none[;}]/);
    expect(css).toMatch(/:popover-open/);
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { siteName } from '../../src/lib/site-name';
import { builtCss, mediaBlocks } from '../support/built-css';

const out = join(process.cwd(), 'out');
const page = (path: string): string => readFileSync(join(out, path, 'index.html'), 'utf8');
const home = page('.');
const listed = page('timeline');
const css = builtCss();

/** The timeline's years, as the exported markup holds them. */
function timelineOf(html: string): string {
  const list = /<ol aria-label="Events by year"[\s\S]*<\/ol>/.exec(html)?.[0] ?? '';

  return list.replaceAll(/ data-later=""/g, '');
}

describe('home and timeline pages in the built output', () => {
  it('holds the same timeline as the timeline page, so scrolling can open the one into the other with no script', () => {
    expect(timelineOf(home).length).toBeGreaterThan(0);
    expect(timelineOf(home)).toBe(timelineOf(listed));
  });

  it('marks the same posts as left out of the short list on both pages, so either scrolls into the other', () => {
    const entries = [...home.matchAll(/<li [^>]*data-step="\d+"[^>]*>/g)].map((match) => match[0]);
    const shown = entries.filter((entry) => !entry.includes('data-later'));

    expect(entries.length).toBeGreaterThan(shown.length);
    /* Updates wait for the scroll, so the short list is the newest of everything else. */
    const notUpdates = entries.map((entry) => entry.replace(' data-later=""', '')).filter((entry) => !entry.includes('data-kind="Update"'));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(notUpdates.slice(0, shown.length));
    expect([...listed.matchAll(/<li [^>]*data-step="\d+"[^>]*>/g)].map((match) => match[0])).toEqual(entries);
  });

  it('gives each page one level-one heading of its own', () => {
    const headings = (html: string): string[] => [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((match) => (match[1] ?? '').replaceAll(/<[^>]*>/g, ''));

    expect(headings(home)).toEqual([`${siteName}.`]);
    expect(headings(listed)).toEqual(['Timeline']);
  });

  it('runs the script that follows the reader between the two addresses on both pages, after the list it measures', () => {
    for (const html of [home, listed]) {
      expect(html.indexOf('replaceState')).toBeGreaterThan(html.indexOf('aria-label="Events by year"'));
    }
  });

  it('opens the timeline page at the list with scripts off, and the home page at the top', () => {
    expect(listed).toContain('<noscript><meta content="0;url=#list" http-equiv="refresh"/></noscript>');
    expect(listed).toContain('id="list"');
    expect(home).not.toContain('http-equiv="refresh"');
  });

  it('is not in the search index as a second posts page, nor is the timeline page', () => {
    expect(home).not.toContain('data-pagefind-body');
    expect(listed).not.toContain('data-pagefind-body');
  });

  it('drops updates from the home page where the list cannot open with the scroll', () => {
    for (const block of [mediaBlocks(css, '(prefers-reduced-motion: reduce)').join(''), css.slice(css.indexOf('@supports not (animation-timeline:scroll())'))]) {
      expect(block).toContain('[data-kind=Update]');
    }
  });

  it('opens the list from a scroll timeline, only where motion is welcome and on screen', () => {
    const blocks = mediaBlocks(css, 'screen and (prefers-reduced-motion: no-preference)').join('');

    expect(blocks).toContain('@supports (animation-timeline:scroll())');
    expect(blocks).toContain('animation-timeline:scroll(root)');
    expect(blocks).toContain('overflow-anchor:none');
  });
});

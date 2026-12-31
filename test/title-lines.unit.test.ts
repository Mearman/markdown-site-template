import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { maxPinnedTitleLines, pinnedTitleFontSize, pinnedTitleLineHeight, pinnedTitleWidth, phoneWidth } from '../src/lib/pinned-title';
import { pinnedTitleLines, pinnedTitleTextWidth } from '../src/lib/quality/title-lines';
import { unmeasurableCharacters } from '../src/lib/ubuntu';

/* Chromium's own layout of every title the site has had: a block with the pinned title's font, weight, size and width on a 375 px viewport, its line count and the title's one-line width. Recorded in the browser the fixture names. */
const chromium = z
  .object({
    fontSize: z.number(),
    lineHeight: z.number(),
    rows: z.array(z.object({ lines: z.number().int().positive(), title: z.string(), width: z.number().positive() })).nonempty(),
    viewport: z.number(),
    width: z.number(),
  })
  .parse(JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/pinned-title-chromium.json'), 'utf8')));

/* The browser lays text out in fixed-point units of this many to a CSS pixel. */
const layoutUnitsPerPixel = 64;
/* How far the table's one-line width may differ from Chromium's: one layout unit. */
const layoutUnit = 1 / layoutUnitsPerPixel;

describe('the pinned title on a phone', () => {
  it('is laid out at the size, line height and width the browser recording used', () => {
    expect([chromium.viewport, chromium.width, chromium.fontSize, chromium.lineHeight]).toEqual([phoneWidth, pinnedTitleWidth, pinnedTitleFontSize, pinnedTitleLineHeight]);
  });

  it('measures every recorded title within one layout unit of Chromium', () => {
    const off = chromium.rows.filter((row) => Math.abs(pinnedTitleTextWidth(row.title) - row.width) > layoutUnit).map((row) => `${row.title}: ${String(pinnedTitleTextWidth(row.title))} against ${String(row.width)}`);
    expect(off).toEqual([]);
  });

  it('wraps every recorded title to the line count Chromium gives it', () => {
    const off = chromium.rows.filter((row) => pinnedTitleLines(row.title) !== row.lines).map((row) => `${row.title}: ${String(pinnedTitleLines(row.title))} against ${String(row.lines)}`);
    expect(off).toEqual([]);
  });

  it('records titles on both sides of the limit, so the line counts are tested where the rule cuts', () => {
    expect(chromium.rows.some((row) => row.lines === maxPinnedTitleLines)).toBe(true);
    expect(chromium.rows.some((row) => row.lines > maxPinnedTitleLines)).toBe(true);
  });
});

describe('pinnedTitleTextWidth', () => {
  it('applies the font kerning between neighbouring characters', () => {
    expect(pinnedTitleTextWidth('AV')).toBeLessThan(pinnedTitleTextWidth('A') + pinnedTitleTextWidth('V'));
  });

  it('scales with the length of the text', () => {
    expect(pinnedTitleTextWidth('word word')).toBeGreaterThan(pinnedTitleTextWidth('word'));
    expect(pinnedTitleTextWidth('')).toBe(0);
  });
});

describe('pinnedTitleLines', () => {
  const word = 'measure';
  const perLine = (count: number): string => Array.from({ length: count }, () => word).join(' ');
  /* More copies of the word than any phone line holds. */
  const plenty = 64;
  /* The most copies of the word that fit on one line, found from the width function itself. */
  const fit = Array.from({ length: plenty }, (_, index) => index + 1).filter((count) => pinnedTitleTextWidth(perLine(count)) <= pinnedTitleWidth).at(-1) ?? 0;

  it('keeps a line while it fits and breaks before the word that does not', () => {
    expect(fit).toBeGreaterThan(0);
    expect(pinnedTitleLines(perLine(fit))).toBe(1);
    expect(pinnedTitleLines(perLine(fit + 1))).toBe(2);
    expect(pinnedTitleLines(perLine(maxPinnedTitleLines * fit + 1))).toBe(maxPinnedTitleLines + 1);
  });

  it('breaks after a hyphen between letters, but not at a no-break space or an underscore', () => {
    const words = Array.from({ length: maxPinnedTitleLines * fit + 1 }, () => word);
    expect(pinnedTitleLines(words.join('-'))).toBeGreaterThan(1);
    expect(pinnedTitleLines(words.join('\u00A0'))).toBe(1);
    expect(pinnedTitleLines(words.join('_'))).toBe(1);
  });

  it('gives a word wider than the line a line of its own', () => {
    expect(pinnedTitleLines(word.repeat(fit * 2))).toBe(1);
    expect(pinnedTitleLines(`a ${word.repeat(fit * 2)}`)).toBe(2);
  });

  it('refuses a title with a character the font lacks, which unmeasurableCharacters names', () => {
    expect(unmeasurableCharacters('a \u{1F600} b \u{1F600}')).toEqual(['\u{1F600}']);
    expect(unmeasurableCharacters(perLine(1))).toEqual([]);
    expect(() => pinnedTitleLines('\u{1F600}')).toThrow(/no advance/);
  });
});

import * as z from 'zod/mini';

import table from '../../node_modules/.cache/site-data/pinned-title-font.json';

/* The table scripts/generate-title-font.ts writes: each character's advance and each kerned pair's adjustment, in font units. */
const font = z
  .object({
    advances: z.array(z.tuple([z.string(), z.number()])),
    kerning: z.array(z.tuple([z.string(), z.number()])),
    unitsPerEm: z.number().check(z.positive()),
  })
  .parse(table);
const advances: ReadonlyMap<string, number> = new Map(font.advances);
const kerning: ReadonlyMap<string, number> = new Map(font.kerning);

/** The advance, in em, to set aside for each grapheme the font table has no advance for, which the browser draws in a fallback face of unknown width: two ems, a generous bound for a single colour emoji, which Chrome on macOS lays out 1.25 em wide at 12 and 12.8 pixels, the full sizes of the labels, and about 1 em from 24 pixels up. An emoji sequence the system font cannot join is laid out as the sum of its parts and is not covered. A grapheme drawn narrower only takes more room than it needs: a minimap label's type is made smaller, and a graph label may take another line or, past its kind's limit, fail the build. */
export const fallbackAdvanceEm = 2;

/* Text is measured per grapheme, the unit the browser draws: the font table holds one advance per character, so a grapheme of several code points has no advance and is reported. */
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * Split at browser character boundaries, including combining marks and joined emoji.
 * @param text - The text to measure or wrap.
 * @returns The graphemes in text order.
 */
export function graphemesOf(text: string): string[] {
  // Every printable ASCII character forms exactly one grapheme.
  return /^[ -~]*$/u.test(text) ? text.split('') : Array.from(graphemes.segment(text), (part) => part.segment);
}

/**
 * The characters of a text that the pinned title's font table has no advance for, which the browser would draw in a fallback font of unknown width.
 * @param text - The text.
 * @returns Each such character once, in order of first appearance; empty when the whole text can be measured.
 */
export function unmeasurableCharacters(text: string): readonly string[] {
  return [...new Set(graphemesOf(text).filter((character) => !advances.has(character)))];
}

/**
 * Measures a run of Ubuntu Light from the site's recorded advances and kerning pairs.
 * @param text - A single line.
 * @param size - The drawing size of the type.
 * @param fallbackEm - Space in em to reserve for each grapheme missing from Ubuntu. Omit to reject unknown widths.
 * @returns The advance in drawing units.
 */
export function ubuntuTextWidth(text: string, size: number, fallbackEm?: number): number {
  const characters = graphemesOf(text);
  let units = 0;
  characters.forEach((character, index) => {
    const advance = advances.get(character) ?? (fallbackEm === undefined ? undefined : fallbackEm * font.unitsPerEm);
    if (advance === undefined) {
      throw new Error(`the pinned title font has no advance for "${character}"; regenerate the font metrics cache with pnpm generate:font or avoid the character`);
    }
    const next = characters[index + 1];
    units += advance + (next === undefined ? 0 : (kerning.get(`${character}${next}`) ?? 0));
  });

  return (units * size) / font.unitsPerEm;
}

/* A break opportunity as the browser finds one in text with no hyphenation: after a space (a no-break space is not one), and after a hyphen between two letters. */
const breakAfter = /(?<= )|(?<=\p{L}-)(?=\p{L})/u;

/**
 * The number of lines a text wraps to, wrapping greedily at each break opportunity as the browser does. A word wider than the line takes a line of its own and overflows it.
 * @param text - The text.
 * @param limit - The width of a line, in the unit of `measure`.
 * @param measure - The width of a run of the text laid out on one line.
 * @returns The line count, at least 1.
 */
export function wrappedLineCount(text: string, limit: number, measure: (run: string) => number): number {
  let lines = 1;
  let line = '';
  for (const piece of text.split(breakAfter)) {
    const joined = `${line}${piece}`;
    if (line !== '' && measure(joined.trimEnd()) > limit) {
      lines += 1;
      line = piece;
    } else {
      line = joined;
    }
  }

  return lines;
}

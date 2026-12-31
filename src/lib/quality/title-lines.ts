import { pinnedTitleFontSize, pinnedTitleWidth } from '../pinned-title';
import { ubuntuTextWidth, unmeasurableCharacters, wrappedLineCount } from '../ubuntu';

/**
 * The width of a run of text in the pinned title's font, with the font's kerning applied between neighbouring characters. The widths come from node_modules/.cache/site-data/pinned-title-font.json, which scripts/generate-title-font.ts writes from the site's typeface.
 * @param text - The text, laid out on one line.
 * @returns Its advance in CSS pixels at the pinned title's font size.
 * @throws Error - when the text holds a character the font table has no advance for.
 */
export function pinnedTitleTextWidth(text: string): number {
  return ubuntuTextWidth(text, pinnedTitleFontSize);
}

/**
 * The number of lines a title wraps to in the pinned title on a phone, wrapping greedily at each break opportunity as the browser does. A word wider than the line takes a line of its own and overflows it.
 * @param title - The title.
 * @returns The line count, at least 1.
 * @throws Error - when the title holds a character {@link unmeasurableCharacters} reports.
 */
export function pinnedTitleLines(title: string): number {
  const unmeasurable = unmeasurableCharacters(title);
  if (unmeasurable.length > 0) {
    throw new Error(`the pinned title font has no advance for ${unmeasurable.map((character) => `"${character}"`).join(', ')}`);
  }

  return wrappedLineCount(title, pinnedTitleWidth, pinnedTitleTextWidth);
}

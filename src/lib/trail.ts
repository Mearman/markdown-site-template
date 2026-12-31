/* Pure and free of Node imports, so the client-side progress indicator can use it. */

export interface OutlineEntry {
  readonly depth: number;
  /* The fragment id the rendered heading carries, so `#id` jumps to it. */
  readonly id: string;
  readonly text: string;
}

/**
 * Where a position lies along a span, as a fraction clamped to the span.
 * @param position - A coordinate on the same axis as the span, in pixels.
 * @param start - Where the span begins.
 * @param end - Where the span ends.
 * @returns A number from 0 to 1, with 0 for a span that has no length.
 */
export function fractionOf(position: number, start: number, end: number): number {
  const length = end - start;
  if (length <= 0) {
    return 0;
  }

  return Math.min(1, Math.max(0, (position - start) / length));
}

/**
 * How much room the article needs after its last heading so that heading can scroll to the reading line. A heading in the last screenful of a page can never reach the line however far the reader scrolls, so its tick would have no scroll position of its own: this is the difference, and filling it makes every heading reachable by scrolling, a fragment link or a click on its tick alike.
 * @param windowHeight - The window's height in pixels.
 * @param line - The reading line's distance from the top of the window, in pixels.
 * @param documentHeight - The document's height without any such room, in pixels.
 * @param lastTop - The last heading's distance from the top of the document, in pixels.
 * @returns The room to add below the article in pixels, never negative.
 */
export function tailSpace(windowHeight: number, line: number, documentHeight: number, lastTop: number): number {
  return Math.max(0, lastTop - line - (documentHeight - windowHeight));
}

/* Layout positions are fractional pixels, so a heading scrolled to sit exactly on the reading line can measure a fraction below it. */
const reachTolerance = 2;

/**
 * Whether a heading counts as reached: its top is on or above the reading line, within a couple of pixels so a heading scrolled exactly to the line is not missed by a fraction.
 * @param top - The heading's distance from the top of the window, in pixels.
 * @param line - The reading line's distance from the top of the window, in pixels.
 * @returns True when the reader has reached the heading.
 */
export function hasReached(top: number, line: number): boolean {
  return top <= line + reachTolerance;
}

/**
 * Where the pinned section heading starts below the header: the pinned title's height rounded down, never up. The title is rarely a whole number of pixels tall, so a heading pinned at the rounded-up height starts a fraction of a pixel below the title and lets a sliver of body text show between them, whereas one pinned at the rounded-down height overlaps the title by less than a pixel and the title, which stacks above it, hides the overlap.
 * @param height - The pinned title's height in pixels, possibly fractional.
 * @returns The offset in whole pixels.
 */
export function pinOffset(height: number): number {
  return Math.floor(height);
}

/**
 * Where to scroll the window so a heading sits just under the pinned title. Section headings are sticky, so the browser's own fragment jump aims at where a heading is pinned at that moment, not where it sits in the flow: a heading the reader has already passed is pinned near the top and the jump barely moves. This takes the heading's place in the flow instead.
 * @param naturalTop - The heading's distance from the top of the document where it sits in the flow, with its pinning switched off.
 * @param pinnedAt - How far below the top of the window a pinned heading sits: the header and the pinned title.
 * @returns The scroll position in pixels, never negative.
 */
export function jumpTarget(naturalTop: number, pinnedAt: number): number {
  return Math.max(0, naturalTop - pinnedAt);
}

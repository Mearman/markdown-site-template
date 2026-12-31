import { rootFontSize } from './pinned-title';
import { fallbackAdvanceEm, ubuntuTextWidth, wrappedLineCount } from './ubuntu';

/* The geometry of a heading's label in the CSS minimap, in rems. The stylesheet draws the label with it, and the count of lines the label's text runs to is worked out from it, so the two cannot drift apart. */

/** The width every label opens to. */
export const labelWidthRem = 16;

/** The size of a label's type at full size. */
export const labelTypeRem = 0.8;

/** The room left empty at each side of a label's text. */
export const labelPaddingRem = 0.5;

/**
 * How many lines a heading's label runs to at full size, wrapped as the browser wraps it in the label's width and type, from the site's font. A label's box is made as tall as this many lines, and the text's width is set in ems of its own type, so it wraps into the same lines at whatever size the type is drawn.
 * @param text - The heading's text.
 * @returns The line count, at least 1.
 */
export function labelLines(text: string): number {
  const typeSize = labelTypeRem * rootFontSize;
  const lineWidth = (labelWidthRem - 2 * labelPaddingRem) * rootFontSize;

  return wrappedLineCount(text, lineWidth, (run) => ubuntuTextWidth(run, typeSize, fallbackAdvanceEm));
}

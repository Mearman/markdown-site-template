/* The measurements of the minimap that more than the minimap's own stylesheet reads. */

import { contentPaddingRem, rootFontSize } from './pinned-title';

/** The narrowest window, in CSS pixels, laid out for a desktop: a narrower one draws the minimap as a strip a finger can press, and shows the progress bar under the header. */
export const minimapDesktopWidth = 1024;

/** A width between two whole pixels, so that the two queries below never both match, or both miss, a window a zoom leaves a fraction of a pixel wide. */
const queryEpsilon = 0.02;

/** The media query for a window wide enough for the desktop layout, shared by the stylesheets. */
export const desktopMinimapQuery = `screen and (min-width: ${String(minimapDesktopWidth)}px)`;

/** The media query for a window too narrow for the desktop layout: the complement of `desktopMinimapQuery` on screens. */
export const phoneMinimapQuery = `screen and (max-width: ${String(minimapDesktopWidth - queryEpsilon)}px)`;

/** The width, in CSS pixels, of what a finger presses to open the strip in a narrow window: the page's side padding, so that it covers none of the article's text. It meets the 24 pixel minimum of WCAG 2.5.8. */
export const minimapTouchTarget = contentPaddingRem * rootFontSize;

/** The width, in CSS pixels, the shut strip is drawn at in a narrow window. */
export const minimapPhoneStripWidth = minimapTouchTarget / 2;

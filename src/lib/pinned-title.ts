/** The root font size the page's rem lengths resolve against, in CSS pixels: the browsers' default, which the site does not change. */
export const rootFontSize = 16;

/** The page content's side padding, in rem; src/styles/layout.css.ts sets the padding from it. */
export const contentPaddingRem = 1.5;

/** The narrowest phone the pinned title is laid out for, in CSS pixels: the 375 px wide viewport of the iPhone SE and of the smaller current iPhones, the width a phone layout is commonly checked at. */
export const phoneWidth = 375;

/** The width of the pinned title's line box on a {@link phoneWidth} viewport, in CSS pixels: the viewport less the content padding on each side. The minimap's strip lies inside the right padding (src/styles/minimap-css.css.ts), so it takes no width from the title. */
export const pinnedTitleWidth = phoneWidth - 2 * contentPaddingRem * rootFontSize;

/** The pinned title's font size on a phone, in CSS pixels: one step above the page's body size ({@link rootFontSize}), so the title still reads as the heading over the text it pins above while a typical title fits in {@link maxPinnedTitleLines} lines. */
export const pinnedTitleFontSize = 18;

/** The pinned title's line height on a phone, as a multiple of its font size. */
export const pinnedTitleLineHeight = 1.2;

/** The most lines the pinned title may take on a phone: more pins a block that crowds the article it heads. */
export const maxPinnedTitleLines = 2;

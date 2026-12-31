/* The timeline spine's measurements, shared by the timeline and by the pinned heading that has to cover what hangs out of the column. */

export const spineWidth = '2px';
export const dotSize = '0.75rem';
/** The page-coloured ring around each dot, which parts it from the spine. */
export const dotRing = '3px';

/** How far a dot and its ring reach left of the column's edge: the dot is centred on the spine, whose start edge is the column's. */
export const dotOverhang = `calc((${dotSize} - ${spineWidth}) / 2 + ${dotRing})`;

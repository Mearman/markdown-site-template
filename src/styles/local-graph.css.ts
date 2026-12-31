import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from './theme.css';

/** The panel under an article that draws the page's neighbourhood. */
export const localGraphPanel = style({ margin: '2rem 0 0' });

/** The drawing's window: as wide as the column and no taller than a screenful less the header. A neighbourhood larger than that scrolls inside it rather than shrinking, so its labels stay the size the site map draws them; a focused node scrolls into view, so the keyboard reaches every one. */
export const localGraphScroller = style({ border: `1px solid ${vars.color.selection}`, borderRadius: '0.25rem', maxHeight: 'min(28rem, calc(100svh - 8rem))', overflow: 'auto' });

export const localGraphCaption = style({ color: vars.color.muted, fontSize: '0.875rem', marginBottom: '0.5rem' });

/** The drawing at its own size, centred when it is narrower than the column. */
export const localGraphSurface = style({ display: 'block', margin: '0 auto', maxWidth: 'none' });

/* The page being read is the one node drawn in the accent colour, so the reader can find themselves in the drawing. */
globalStyle(`${localGraphSurface} a[aria-current="page"] path[data-body]`, { stroke: vars.color.accent, strokeWidth: 3 });

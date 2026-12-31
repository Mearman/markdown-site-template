import { globalStyle, keyframes, style, styleVariants } from '@vanilla-extract/css';

import { restoringAttribute } from '../lib/timeline-address';
import { maxSpacingStep } from '../lib/timeline';

import { heroTravel } from './layout.css';
import { dotRing, dotSize, spineWidth } from './spine';
import { vars } from './theme.css';
import { timelineColours } from './timeline-colours';

/* The room one spacing step stands for; at the largest step a post sits four lines below its neighbour. */
const stepSize = '0.5rem';
const indent = '1.5rem';
/* From the start of an entry's text back to the middle of the spine. */
const toSpine = `calc(${indent} + ${spineWidth} / 2)`;
/* The room above and below an entry's box, which keeps neighbouring boxes apart even where no spacing step does. */
const entryGap = '0.375rem';
const cardBorder = '1px';
const cardPadding = '0.75rem';
/* A dot's distance down its entry: level with the title inside the box, and level with it once the box has no border or padding, as in the short list. */
const bareDotTop = '0.6rem';
const dotTop = `calc(${bareDotTop} + ${cardBorder} + ${cardPadding})`;
/* The width of an update's box when it stands left of the spine, and the narrowest window whose margin beside the reading column, past the site's navigation, holds it. */
const updateLane = '12rem';
const twoSided = 'screen and (min-width: 80em)';

const colour = (role: keyof typeof timelineColours): string => vars.color[timelineColours[role].token];

/** The outer list of years, which draws the spine down its start edge. */
export const timeline = style({
  borderInlineStart: `${spineWidth} solid ${colour('spine')}`,
  listStyle: 'none',
  margin: '1.5rem 0',
  padding: `0 0 0 ${indent}`,
});

export const year = style({ margin: 0, padding: 0 });

export const yearHeading = style({
  color: colour('heading'),
  fontSize: '1.75rem',
  fontWeight: 500,
  lineHeight: 1.2,
  margin: '1.5rem 0 0.5rem',
});

/** The years without posts: the spine turns dashed behind the note, which covers the solid line with the page colour. */
export const quiet = style({
  background: vars.color.background,
  borderInlineStart: `${spineWidth} dashed ${colour('spine')}`,
  color: colour('quiet'),
  fontStyle: 'italic',
  margin: `1rem 0 1rem calc(-1 * (${indent} + ${spineWidth}))`,
  padding: `1.5rem 0 1.5rem ${indent}`,
});

export const months = style({ listStyle: 'none', margin: 0, padding: 0 });

export const monthHeading = style({
  color: colour('heading'),
  fontSize: '1.1rem',
  fontWeight: 500,
  margin: '1rem 0 0.25rem',
});

export const entries = style({ listStyle: 'none', margin: 0, padding: 0 });

/** The room above a post for each spacing step from 0 to `maxSpacingStep`, chosen by the server so the layout needs no script. */
export const entryStep = styleVariants(Object.fromEntries(Array.from({ length: maxSpacingStep + 1 }, (_, step) => [step, { marginBlockStart: `calc(${String(step)} * ${stepSize})` }])));

/** One post in its own box, its dot sitting on the spine level with its title. */
export const entry = style({
  paddingBlock: entryGap,
  position: 'relative',
  selectors: {
    '&::before': {
      background: colour('dot'),
      borderRadius: '50%',
      boxShadow: `0 0 0 ${dotRing} ${vars.color.background}`,
      content: '""',
      height: dotSize,
      insetBlockStart: dotTop,
      insetInlineStart: `calc(-1 * ${toSpine} - ${dotSize} / 2)`,
      position: 'absolute',
      width: dotSize,
    },
  },
});

/* An update of an earlier post has a dashed box and a hollow dot, and on a wide window its box stands left of the spine, so it never reads as new work. */
const update = `.${entry}[data-kind="Update"]`;

globalStyle(update, { '@media': { [twoSided]: { marginInlineStart: `calc(-1 * (${updateLane} + 2 * ${indent} + ${spineWidth}))`, width: updateLane } } });
globalStyle(`${update}::before`, {
  '@media': { [twoSided]: { insetInlineStart: `calc(${updateLane} + ${toSpine} - ${dotSize} / 2)` } },
  background: vars.color.background,
  border: `${spineWidth} solid ${colour('dot')}`,
  boxSizing: 'border-box',
});

/** A post's title. The site pins every `article h4` as a section heading of the post being read; a timeline entry's title is no section heading, so it stays in the flow, and the class outranks that element rule. */
export const entryTitle = style({
  background: 'none',
  color: colour('title'),
  fontSize: '1.2rem',
  fontWeight: 700,
  lineHeight: 1.35,
  margin: 0,
  overflowWrap: 'anywhere',
  padding: 0,
  position: 'static',
});

export const entryDate = style({ color: colour('date'), display: 'block', minWidth: '100%', fontSize: '0.875rem', fontVariantNumeric: 'tabular-nums' });

export const entryDescription = style({ color: colour('description'), fontSize: '0.925rem', margin: '0.5rem 0 0', overflowWrap: 'anywhere' });

export const entryTags = style({ color: colour('tags'), fontSize: '0.8rem', letterSpacing: '0.01em', margin: '0.25rem 0 0', overflowWrap: 'anywhere' });

/* A post's title, date and the rest wrap in one line, so that the date can sit beside the title in the home page's short list. */
globalStyle(`.${entry} article`, { alignItems: 'baseline', border: `${cardBorder} solid color-mix(in srgb, ${colour('spine')} 35%, transparent)`, borderRadius: '0.5rem', columnGap: '0.5rem', display: 'flex', flexWrap: 'wrap', padding: `${cardPadding} 1rem` });

globalStyle(`${update} article`, { borderStyle: 'dashed' });

globalStyle(`${update} .${entryTitle}`, { fontSize: '1rem' });

/** The home page's wrapper of the timeline. */
export const atHome = style({});

/* Where the list cannot open with the scroll, the home page shows the whole timeline from the start, so there it drops the updates, and any month or year that holds nothing else. The timeline page keeps them. */
const otherThanUpdate = `.${entry}:not([data-kind="Update"])`;
globalStyle(`.${atHome} .${entry}[data-kind="Update"], .${atHome} .${months} > li:not(:has(${otherThanUpdate})), .${atHome} .${year}:not(:has(${otherThanUpdate}))`, {
  '@media': { '(prefers-reduced-motion: reduce)': { display: 'none' } },
  '@supports': { 'not (animation-timeline: scroll())': { display: 'none' } },
});

/** A post's description and tags, on a line of their own. */
export const entryMore = style({ flexBasis: '100%' });

/** A block of one grid row, which can close to no height. */
export const fold = style({ display: 'grid', gridTemplateRows: '1fr' });

/** The row's content. A flow root keeps its children's margins inside it, so closing the row hides them too; only the block axis is clipped, since the dashed spine reaches out to the side. */
export const foldBody = style({ display: 'flow-root', minHeight: 0, overflowY: 'clip' });

/** A timeline that starts as a short list of the newest posts and opens as the page scrolls. */
export const openingTimeline = style({});

/* The scroll over which the list opens: the name's travel and then the rest of the introduction above it, so the list finishes opening as its title reaches the header. It depends only on the window, so the progress follows the scroll position alone and not the page's height, which grows as the list opens. */
const openRange = `calc(${heroTravel} + 12rem)`;

/* Only the start of each animation is keyframed: the end is the element's own style, the whole timeline. Where any condition below fails, or the timeline is inactive, the whole timeline therefore shows. */
const closed = keyframes({ from: { gridTemplateRows: '0fr' } });
const unspaced = keyframes({ from: { marginBlockStart: 0 } });
const tight = keyframes({ from: { paddingBlock: 0 } });
const unlined = keyframes({ from: { borderColor: 'transparent' } });
const linkLike = keyframes({ from: { color: 'var(--mantine-color-anchor)', fontSize: '1rem', fontWeight: 300 } });
const beside = keyframes({ from: { minWidth: '0%' } });
const faded = keyframes({ from: { opacity: 0 } });
const unboxed = keyframes({ from: { borderColor: 'transparent', borderWidth: 0, padding: 0 } });
const raised = keyframes({ from: { insetBlockStart: bareDotTop } });

function opening(selector: string, animation: string): void {
  globalStyle(selector, {
    '@media': {
      'screen and (prefers-reduced-motion: no-preference)': {
        '@supports': { '(animation-timeline: scroll())': { animation: `${animation} linear both`, animationRange: `0 ${openRange}`, animationTimeline: 'scroll(root)' } },
      },
    },
  });
}

/** An empty element just past the scroll position where the list has finished opening, since a browser lands on a whole pixel and could stop a fraction short of the end. No ancestor of it may be positioned, so that its offset is from the top of the document. */
export const listOpen = style({ height: 0, insetBlockStart: `calc(${openRange} + 1px)`, insetInlineStart: 0, position: 'absolute', width: '1px' });

/* The page must scroll past the whole range on any window, or the posts left out could never be reached. Scroll anchoring would move the scroll position as the list grows, which would feed back into the animation. */
globalStyle(`.${openingTimeline}`, {
  '@media': {
    'screen and (prefers-reduced-motion: no-preference)': {
      '@supports': { '(animation-timeline: scroll())': { minHeight: `calc(100lvh + ${openRange})`, overflowAnchor: 'none' } },
    },
  },
});

/* A post's description, the year and month headings and the quiet years are closed for every post; the whole entry only for those past the short list. */
opening(`.${openingTimeline} :is(.${year} > .${fold}, .${months} > li > .${fold}, .${entryMore})`, closed);
opening(`.${openingTimeline} .${entry}[data-later] > .${fold}`, closed);
opening(`.${openingTimeline} [data-home-heading] > .${fold}`, closed);
opening(`.${openingTimeline} [data-home-heading]`, tight);
opening(`.${openingTimeline} .${months} > li, .${openingTimeline} .${entries} > li`, unspaced);
opening(`.${openingTimeline} .${entry}[data-later]`, `${unspaced} linear both, ${tight}`);
opening(`.${openingTimeline} .${entry} article`, unboxed);
opening(`.${openingTimeline} .${entry}::before`, raised);
opening(`.${openingTimeline} .${entry}[data-later]::before`, `${faded} linear both, ${raised}`);
opening(`.${openingTimeline} .${timeline}`, unlined);
opening(`.${openingTimeline} .${entryTitle}`, linkLike);
opening(`.${openingTimeline} .${entryDate}`, beside);

/* See `restoringAttribute`: the position being restored may only exist once the list is open. */
globalStyle(`:root[${restoringAttribute}] .${openingTimeline} *, :root[${restoringAttribute}] .${openingTimeline} *::before`, { animation: 'none !important' });

/* A link the short list hides can still be reached by keyboard, so reaching one opens the list at once. */
globalStyle(`.${openingTimeline}:has([data-later] :focus-visible, [data-home-heading] :focus-visible) *, .${openingTimeline}:has([data-later] :focus-visible, [data-home-heading] :focus-visible) *::before`, { animation: 'none !important' });

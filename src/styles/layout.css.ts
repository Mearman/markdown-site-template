import { createVar, globalStyle, keyframes, style } from '@vanilla-extract/css';

import { desktopMinimapQuery } from '../lib/minimap';
import { contentPaddingRem, pinnedTitleFontSize, pinnedTitleLineHeight, rootFontSize } from '../lib/pinned-title';
import { heroAttribute } from '../lib/site-name';
import { themeModeAttribute, themeModes } from '../lib/theme-mode';
import { dotOverhang } from './spine';
import { vars } from './theme.css';

const wide = 'screen and (min-width: 768px)';
/* Every width under {@link wide}. */
const phone = 'screen and (max-width: 767px)';
export const desktopMinimap = desktopMinimapQuery;

export const barHeight = '3.5rem';
const shellPadding = '4rem';
const restSize = '1.25rem';

/* The home heading and the header name share a line height so one scales exactly onto the other. */
const nameLineHeight = 1.1;

/* The home heading sits this far below the top of the content, so the header name can be drawn over it. */
const homeOffset = '18svh';

/* Where the header name rests: centred in the bar. */
const restTop = `calc((${barHeight} - ${restSize} * ${String(nameLineHeight)}) / 2)`;

/* Narrow windows stack the nav above the content: one row of links where they fit, and below that two rows of three, never a wrap the home heading's position cannot predict. These are the nav's heights with its padding, for placing that heading. */
/* The six links, their gaps and the nav's padding come to just under this width. */
const oneRow = 'screen and (min-width: 512px)';
const twoRows = 'screen and (max-width: 511px)';
const oneRowNavHeight = '3.25rem';
const twoRowNavHeight = '5.5rem';

/* How much larger the home heading is than the header name, and how far down the page the heading starts relative to the header name. */
const heroScale = createVar();
/** How far the page scrolls while the home page's name rises into the header. */
export const heroTravel = createVar();

/* Where the header name rests: this far from the bar's left edge. */
const narrowInset = '1.5rem';
const wideInset = '2rem';

/** The page content's side padding. The home heading's left edge is the content column's: the column is centred in the space beside the nav, inside the content's side padding, and no wider than its maximum. These are measured against the header bar's width (container query units), which is the page's width without its scrollbar. */
export const contentPadding = `${String(contentPaddingRem)}rem`;
const headingOffset = (before: string): string => `calc(${before} + ${contentPadding} + max(0px, (100cqw - ${before} - 2 * ${contentPadding} - ${vars.space.column}) / 2))`;

/* How far right of its resting place the header name starts, so it can be drawn over the heading and then move left into the bar. */
const heroShift = createVar();

globalStyle(':root', {
  '@media': {
    'screen and (min-width: 480px)': { vars: { [heroScale]: '1.8' } },
    [oneRow]: { vars: { [heroTravel]: `calc(${shellPadding} + ${oneRowNavHeight} + ${homeOffset} - ${restTop})` } },
    [wide]: {
      vars: { [heroScale]: '2.4', [heroShift]: `calc(${headingOffset(vars.space.navWidth)} - ${wideInset})`, [heroTravel]: `calc(${shellPadding} + ${homeOffset} - ${restTop})` },
    },
  },
  vars: { [heroScale]: '1.4', [heroShift]: `calc(${headingOffset('0px')} - ${narrowInset})`, [heroTravel]: `calc(${shellPadding} + ${twoRowNavHeight} + ${homeOffset} - ${restTop})` },
});

/* Only the end state is keyframed: the start is the element's own value on the home page, so a page too short to scroll, whose scroll timeline is inactive, keeps the name over the heading instead of dropping it into the bar. */
const rise = keyframes({ to: { transform: 'none' } });
const reveal = keyframes({ to: { opacity: 1 } });

/**
 * The header bar, fixed to the top and as wide as the page. It is a size container so the home heading's position can be measured against it.
 */
export const header = style({
  '::before': {
    background: vars.color.background,
    borderBottom: `1px solid ${vars.color.selection}`,
    content: '""',
    inset: 0,
    position: 'absolute',
    zIndex: -1,
  },
  alignItems: 'center',
  boxSizing: 'border-box',
  containerType: 'inline-size',
  display: 'flex',
  height: barHeight,
  left: 0,
  position: 'fixed',
  right: 0,
  top: 0,
  /* Named so that posts moving between pages pass under the bar: an unnamed bar is part of the page's own snapshot, which they are painted over. */
  viewTransitionName: 'site-header',
  zIndex: 10,
});

/**
 * The bar's contents: the name at the left, then the search, then the theme control, inset from the bar's edges by the amount the header name's resting position assumes.
 */
export const headerContent = style({
  '@media': { [wide]: { gap: '1.5rem', padding: `0 ${wideInset}` } },
  alignItems: 'center',
  display: 'flex',
  flex: '1 1 auto',
  gap: '0.75rem',
  minWidth: 0,
  padding: `0 ${narrowInset}`,
});

/**
 * The search field's place in the bar: it takes the room between the name and the theme control, up to a comfortable width, and pushes the theme control to the right edge.
 */
export const searchBox = style({ flex: '1 1 4rem', marginLeft: 'auto', maxWidth: '22rem', minWidth: 0, position: 'relative' });

/** The field itself, its Mantine input restyled to the bar's quiet look. */
export const searchInput = style({
  selectors: {
    '&&': { background: 'none', border: `1px solid ${vars.color.selection}`, borderRadius: '0.25rem', color: vars.color.text, fontSize: '0.875rem', height: 'auto', lineHeight: 1.55, minHeight: 0, padding: '0.25rem 0.5rem' },
    '&&:focus': { borderColor: vars.color.strong, outline: 'none' },
    '&&::placeholder': { color: '#757575' },
  },
});

/** The results panel, positioned under the field by the combobox itself. */
export const searchResults = style({
  selectors: {
    '&&': { background: vars.color.background, border: `1px solid ${vars.color.selection}`, borderRadius: '0.25rem', fontSize: '0.875rem', maxHeight: '60svh', minWidth: '14rem', overflowY: 'auto', padding: '0.25rem 0' },
  },
});

/** One result: the highlighted one, by arrow keys or pointer, has the selection background. */
export const searchOption = style({
  selectors: {
    '&&': { borderRadius: 0, color: vars.color.text, fontSize: '0.875rem', lineHeight: 1.35, padding: '0.375rem 0.75rem' },
    '&&[data-combobox-selected]': { background: vars.color.selection, color: vars.color.text },
    '&&:hover': { background: vars.color.selection },
  },
});

export const searchHeading = style({ alignItems: 'baseline', display: 'flex', gap: '0.5rem', justifyContent: 'space-between' });

export const searchExcerpt = style({ color: vars.color.muted, display: 'block', fontSize: '0.75rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });

export const searchKind = style({ color: vars.color.muted, flex: 'none', fontSize: '0.75rem' });

/** The link under the header field's results to the same search on the search page. */
export const searchMore = style({ color: vars.color.muted, display: 'block', fontSize: '0.75rem', padding: '0.375rem 0.75rem 0.125rem' });

/** The search page's field and its button, side by side. */
export const searchForm = style({ alignItems: 'flex-end', display: 'flex', gap: '0.5rem', margin: '1rem 0 1.5rem' });

/** One result on the search page: the title line over the excerpt, as a link. */
export const searchPageHit = style({ display: 'block', lineHeight: 1.35, padding: '0.625rem 0' });

/** A result's excerpt on the search page, which has the room to wrap where the header field's list keeps it to one line. */
export const searchExcerptWrapped = style({ color: vars.color.muted, display: 'block', fontSize: '0.8125rem', marginTop: '0.125rem' });

/** A result's address on the search page, under its excerpt. */
export const searchHitUrl = style({ color: vars.color.muted, display: 'block', fontSize: '0.75rem', overflowWrap: 'anywhere' });

export const searchEmpty = style({ color: vars.color.muted, margin: 0, padding: '0.25rem 0.75rem' });

/**
 * A phone's bar has no room for the mode's name beside the name of the site and the search, so only its icon shows; the control's label still names the mode.
 */
export const themeText = style({ '@media': { [phone]: { display: 'none' } } });

/**
 * The theme control: plain text in the muted colour, like the rest of the page's quiet controls, that turns to the text colour on hover or focus.
 */
export const themeLabel = style({ alignItems: 'center', display: 'inline-flex', gap: '0.375rem', gridArea: '1 / 1', justifySelf: 'start', visibility: 'hidden' });

/* Every mode's label sits in the button's one grid cell, so the button is as wide as the widest of them whichever shows and the control never moves as the mode changes. The stored mode, which the head script has already put on the root element, makes its own label visible, so the right one is there from the first paint and needs no script to catch up. */
for (const mode of themeModes) {
  globalStyle(`:root[${themeModeAttribute}="${mode}"] .${themeLabel}[data-mode="${mode}"]`, { visibility: 'visible' });
}

/** The theme control. Mantine's own button rules are as specific as a single class, so these double the class to win over them wherever the stylesheets come in the page. */
export const themeButton = style({
  selectors: {
    '&&': { border: 0, color: vars.color.muted, fontSize: '0.875rem', fontWeight: 400, height: 'auto', lineHeight: 1.55, padding: 0, vars: { '--button-bg': 'transparent', '--button-color': vars.color.muted, '--button-hover': 'transparent' } },
    '&&:hover, &&:focus-visible': { color: vars.color.strong, vars: { '--button-color': vars.color.strong } },
  },
});

/** The button's label is the one grid cell every mode's text sits in. */
export const themeButtonLabel = style({ selectors: { '&&': { display: 'inline-grid', fontWeight: 400, height: 'auto', lineHeight: 1.55, overflow: 'visible' } } });

/**
 * The site name, which links home. It is named for the view transition so it glides between pages.
 */
export const headerName = style({
  color: vars.color.strong,
  fontSize: restSize,
  fontWeight: 500,
  lineHeight: nameLineHeight,
  textDecoration: 'none',
  transformOrigin: '0 0',
  viewTransitionName: 'site-name',
  whiteSpace: 'nowrap',
});

/* On the home page, in browsers with scroll-driven animations, the header name starts over the page's own heading and rises into the bar as the page scrolls, and the bar's background fades in behind it. The heading's text stays in the page for assistive technology and for browsers without the support, which show it as an ordinary heading. */
const home = `body:has([${heroAttribute}])`;
const scrollDriven = '(animation-timeline: scroll())';
const motionOk = '(prefers-reduced-motion: no-preference)';

globalStyle(`${home} .${headerName}`, {
  '@media': { [motionOk]: { '@supports': { [scrollDriven]: { animation: `${rise} linear both`, animationRange: `0 ${heroTravel}`, animationTimeline: 'scroll(root)', transform: `translate(${heroShift}, ${heroTravel}) scale(${heroScale})` } } } },
});

globalStyle(`${home} .${header}::before`, {
  '@media': { [motionOk]: { '@supports': { [scrollDriven]: { animation: `${reveal} linear both`, animationRange: `0 ${heroTravel}`, animationTimeline: 'scroll(root)', opacity: 0 } } } },
});

/**
 * A page title that stays under the fixed header while the page scrolls. Opaque so body text passes behind it.
 */
export const stickyTitle = style({
  background: vars.color.background,
  /* Carries the background past the column's left edge, over the timeline dots that hang out of it, without moving anything. */
  boxShadow: `calc(-1 * ${dotOverhang}) 0 0 ${vars.color.background}`,
  margin: 0,
  padding: '0.5rem 0',
  position: 'sticky',
  top: barHeight,
  viewTransitionName: 'page-title',
  zIndex: 5,
});

/** The subtitle under a document's title: its authored description as one paragraph, smaller and lower in contrast than the title so the two read as one heading. It wraps in full and is never cut. On a phone it drops to the body size so it stays smaller than the pinned title. */
export const subtitle = style({ '@media': { [phone]: { selectors: { '&&': { fontSize: `${String(rootFontSize)}px` } } } }, selectors: { '&&': { color: vars.color.muted, fontSize: '1.125rem', lineHeight: 1.45, margin: '0.25rem 0 0.75rem' } } });

/* On a phone the pinned title is set smaller than on a wide window, and it wraps in full: it is never clamped or cut with an ellipsis. The title-length rule (src/lib/quality/title-lines.ts) keeps every title within two lines at this size and width, and the subtitle sits outside the pinned block. */
globalStyle('[data-sticky-title] h1', { '@media': { [phone]: { fontSize: `${String(pinnedTitleFontSize)}px`, lineHeight: pinnedTitleLineHeight } } });

/** The narrow-window navigation container, positioning the expanding drawer directly beneath the row. */
export const navHost = style({ position: 'relative' });

export const nav = style({
  '@media': {
    [twoRows]: { selectors: { '&&': { columnGap: '1.5rem', display: 'grid', gridTemplateColumns: 'repeat(3, max-content)', rowGap: '0.5rem' } } },
    [wide]: { paddingLeft: '2rem', paddingRight: '1rem' },
  },
  padding: '0 1.5rem 1rem',
});

export const navList = style({
  display: 'flex',
  lineHeight: '1.75rem',
  gap: '1.5rem',
  listStyle: 'none',
  margin: 0,
  padding: 0,
  '@media': { [wide]: { flexDirection: 'column', gap: '1.75rem' } },
});

/** The navigation row's links. Doubled so they win over the Anchor's own rules however the stylesheets come in the page. */
export const navLink = style({
  selectors: {
    '&&': { color: vars.color.text, fontSize: '1.125rem', textDecoration: 'none' },
    '&&:hover, &&:focus-visible': { color: vars.color.strong },
  },
});

export const navCurrent = style({ selectors: { '&&': { color: vars.color.strong, fontWeight: 700 } } });

export const content = style({
  alignItems: 'flex-start',
  boxSizing: 'border-box',
  display: 'flex',
  justifyContent: 'center',
  minHeight: `calc(100vh - ${barHeight})`,
  padding: `0.5rem ${contentPadding} ${shellPadding}`,
});

/** The narrow-window navigation row, in the page's flow above the content; wide windows have the navbar instead. */
export const mobileNav = style({ '@media': { [wide]: { display: 'none' } }, paddingTop: '0.5rem' });

/** The top-level navigation items and expandable sections in the navbar. */
export const navbarSection = style({ padding: '1.5rem 0.75rem 1rem 1.25rem' });

/** One top-level link in the navbar, shared across blog, graph, topics and tags so all four look identical. */
export const navbarItem = style({
  selectors: {
    '&&': { borderRadius: '0.25rem', color: vars.color.text, lineHeight: 1.45, padding: '0.4375rem 0.75rem' },
    '&&:hover, &&:focus-visible': { background: `color-mix(in srgb, ${vars.color.text} 6%, transparent)`, color: vars.color.strong },
    '&&[data-active]': { background: 'transparent', color: vars.color.accent },
    '&&[data-active]:hover, &&[data-active]:focus-visible': { background: `color-mix(in srgb, ${vars.color.accent} 10%, transparent)`, color: vars.color.accent },
  },
});

export const navbarItemLabel = style({ selectors: { '&&': { fontSize: '1rem', lineHeight: 1.45 } } });

/** A split navigation row in the navbar: the main link beside its dropdown toggle. */
export const navbarSplit = style({ alignItems: 'stretch', display: 'flex', width: '100%' });

export const navbarSplitLink = style({
  selectors: {
    '&&': { borderRadius: '0.25rem 0 0 0.25rem', flex: '1 1 auto', minWidth: 0, width: 'auto' },
  },
});

export const navbarSplitToggle = style({
  selectors: {
    '&&': {
      alignItems: 'center',
      borderRadius: '0 0.25rem 0.25rem 0',
      color: vars.color.muted,
      cursor: 'pointer',
      display: 'inline-flex',
      flex: 'none',
      justifyContent: 'center',
      position: 'relative',
      width: '2rem',
    },
    '&&::before': {
      background: vars.color.selection,
      content: '""',
      height: '1rem',
      left: 0,
      position: 'absolute',
      top: '50%',
      transform: 'translateY(-50%)',
      width: '1px',
    },
    '&&[data-active]': { color: vars.color.accent },
    '&&:hover, &&:focus-visible': { background: `color-mix(in srgb, ${vars.color.text} 6%, transparent)`, color: vars.color.strong },
    '&&[data-active]:hover, &&[data-active]:focus-visible': { background: `color-mix(in srgb, ${vars.color.accent} 10%, transparent)`, color: vars.color.accent },
  },
});

export const navbarPanel = style({ padding: '0.125rem 0 0.375rem' });

/** The chevron inside a split navigation toggle, rotated when its list is open. */
export const splitChevron = style({
  '@media': { '(prefers-reduced-motion: reduce)': { transition: 'none' } },
  display: 'block',
  selectors: { '&[data-rotate]': { transform: 'rotate(180deg)' } },
  transition: 'transform 200ms ease',
});

/** One link inside a collapsible group. */
export const navbarEntry = style({
  selectors: {
    '&&': { borderRadius: '0.25rem', color: vars.color.text, lineHeight: 1.4, padding: '0.125rem 0.5rem 0.125rem 0' },
    '&&:hover, &&:focus-visible': { background: `color-mix(in srgb, ${vars.color.text} 6%, transparent)`, color: vars.color.strong },
    '&&[data-active]': { background: 'transparent', color: vars.color.accent },
    '&&[data-active]:hover, &&[data-active]:focus-visible': { background: `color-mix(in srgb, ${vars.color.accent} 10%, transparent)`, color: vars.color.accent },
  },
});

export const navbarEntryLabel = style({ selectors: { '&&': { fontSize: '0.875rem' } } });

export const navbarEntryCount = style({ selectors: { '&&': { color: vars.color.muted, fontSize: '0.875rem' } } });

/**
 * The home page starts a fixed distance below the top, so the header name can be drawn exactly over its heading.
 */
export const homeColumn = style({ maxWidth: vars.space.column, paddingTop: homeOffset, width: '100%' });

/* Reading column: 36rem for comfortable prose. */
export const column = style({ maxWidth: vars.space.column, width: '100%' });

/** The column of an article, including the room after the last heading, which the reading position measures and writes so that heading can scroll to the reading line. */
export const articleColumn = style({ maxWidth: vars.space.column, paddingBottom: 'var(--tail-space, 0px)', position: 'relative', width: '100%' });

/**
 * The home heading: one line at every width, a fixed multiple of the header name's size. Where scroll-driven animation is available the header name is drawn over it, so the heading itself is made transparent.
 */
export const name = style({
  '@media': { [motionOk]: { '@supports': { [scrollDriven]: { opacity: 0 } } } },
  fontSize: `calc(${restSize} * ${heroScale})`,
  fontWeight: 500,
  lineHeight: nameLineHeight,
  margin: 0,
  whiteSpace: 'nowrap',
});

export const accent = style({ color: vars.color.accent });

export const handle = style({ color: vars.color.muted, display: 'inline-block', letterSpacing: '0.05em', marginTop: '0.25rem' });

export const tagline = style({
  '@media': { [wide]: { fontSize: '2.25rem' } },
  fontSize: '1.875rem',
  fontWeight: 400,
  lineHeight: 1.25,
  margin: '0.5rem 0 1.5rem',
});

/** Kept out of sight but read by assistive technology and outlines: a heading for a page whose content is a drawing. */
export const visuallyHidden = style({
  border: 0,
  clipPath: 'inset(50%)',
  height: '1px',
  margin: '-1px',
  overflow: 'hidden',
  padding: 0,
  position: 'absolute',
  whiteSpace: 'nowrap',
  width: '1px',
});

export const title = style({ fontSize: '2.25rem', fontWeight: 500, lineHeight: 1.15, margin: '0 0 0.5rem' });

export const meta = style({ color: vars.color.muted, display: 'block', marginBottom: '1.5rem' });

export const sidebarHeading = style({
  fontSize: '0.75rem',
  fontWeight: 500,
  letterSpacing: '0.05em',
  margin: '1.5rem 0 0.5rem',
  textTransform: 'uppercase',
});

globalStyle(`.${sidebarHeading} a`, { color: vars.color.muted, textDecoration: 'none' });

export const sidebarList = style({ listStyle: 'none', margin: 0, padding: 0 });

/* The count stays beside the name, on the first line, however long the name is. */
export const sidebarItem = style({ display: 'flex', gap: '0.5rem', justifyContent: 'space-between' });

export const sidebarLink = style({ color: vars.color.text, display: 'inline-block', lineHeight: 1.4, padding: '0.125rem 0', textDecoration: 'none' });

export const sidebarCurrent = style({ color: vars.color.strong, fontWeight: 700 });

export const sidebarCount = style({ color: vars.color.muted, flexShrink: 0 });

/* A heading is a link to itself. */
/* The section heading the reader is in stays pinned under the sticky title, whose height the reading position writes to --sticky-title-height as the title wraps, so a later heading takes the place of the one before it and a jump to a heading leaves it clear of the title. */
globalStyle('article h2, article h3, article h4', {
  background: vars.color.background,
  padding: '0.375rem 0',
  position: 'sticky',
  scrollMarginTop: `calc(${barHeight} + var(--sticky-title-height, 4rem))`,
  top: `calc(${barHeight} + var(--sticky-title-height, 4rem))`,
  zIndex: 4,
});
/* A link to a heading's section lands as a link to the heading would were it not pinned: clear of the bar and the title. */
globalStyle('article :is([data-heading-section], section[data-footnotes])[id]', { scrollMarginTop: `calc(${barHeight} + var(--sticky-title-height, 4rem))` });
/* Only a heading that opens a section is pinned. One inside a quote, a list or another block has no section of its own to link to, so a link to it must find it where it sits in the flow. */
globalStyle('article [data-article-body] :is(h2, h3, h4):not(:is([data-heading-section], section[data-footnotes]) > *)', { position: 'static' });
/* The space below a section heading is the top margin of what follows it, not the heading's own bottom margin. A sticky heading stops where its margin box meets the end of its section, so a bottom margin would leave a strip of the section's last lines showing between that heading and the next one as it replaces it. The selector is more specific than the typography stylesheet's rule for the same margin, which would otherwise win. */
globalStyle('article :is([data-heading-section], section[data-footnotes]) > :is(h2, h3, h4)', { marginBottom: 0 });
globalStyle('article :is([data-heading-section], section[data-footnotes]) > :is(h2, h3, h4) + *', { marginTop: '0.625rem' });
/* Switched on for the instant the reading position reads each heading's place in the flow, since a pinned heading reports where it is pinned. */
globalStyle('html[data-measuring] article h2, html[data-measuring] article h3, html[data-measuring] article h4', { position: 'static' });
/* An embedded picture carries width and height attributes so the page reserves its space, which would stretch it as soon as the column is narrower than the picture: its height follows its width. */
globalStyle('article img', { height: 'auto', maxWidth: '100%' });
globalStyle('article p > picture:only-child img, article p > img[src^="/graphics/"]:only-child', { display: 'block', marginInline: 'auto' });
/* A table wider than the column scrolls sideways inside it rather than widening the whole page, which on a phone would push everything fixed to the right edge off the screen. The rule is github.com's own for rendered markdown (https://github.com/sindresorhus/github-markdown-css/blob/main/github-markdown.css, snapshot http://web.archive.org/web/20261203221326/https://github.com/sindresorhus/github-markdown-css/blob/main/github-markdown.css), so a table reads the same in both places. */
globalStyle('article table', { display: 'block', maxWidth: '100%', overflowX: 'auto', width: 'max-content' });
globalStyle('h2 > a, h3 > a, h4 > a', { color: 'inherit', textDecoration: 'none' });
globalStyle('h2 > a:hover, h3 > a:hover, h4 > a:hover', { textDecoration: 'underline', textDecorationColor: vars.color.accent });

/** A page title is a link to itself: it looks like the title, and underlines on hover like the headings in the text. */
export const titleLink = style({
  color: 'inherit',
  textDecoration: 'none',
  selectors: { '&:hover': { textDecoration: 'underline', textDecorationColor: vars.color.accent } },
});

/* IEEE citations: a footnote marker reads as [n] in the line, not as a raised number, and the footnote list is the numbered reference list. */
globalStyle('sup:has(> a[data-footnote-ref])', { fontSize: 'inherit', verticalAlign: 'baseline' });
globalStyle('a[data-footnote-ref]::before', { content: '"["' });
globalStyle('a[data-footnote-ref]::after', { content: '"]"' });
globalStyle('a[data-footnote-ref]', { textDecoration: 'none' });
/* Leave a line clear beneath the pinned title and the heading at either end of a citation link. */
globalStyle('a[data-footnote-ref], section.footnotes li[id]', {
  scrollMarginTop: `calc(${barHeight} + var(--sticky-title-height, 4rem) + var(--sticky-section-height, 8rem) + 1rem)`,
});
globalStyle('section.footnotes ol', { counterReset: 'reference', listStyle: 'none', margin: 0, padding: 0 });
globalStyle('section.footnotes li', { counterIncrement: 'reference', display: 'flex', gap: '0.6em', margin: '0.5rem 0' });
globalStyle('section.footnotes li::before', { content: '"[" counter(reference) "]"', flex: 'none' });
globalStyle('section.footnotes li > p', { margin: 0, minWidth: 0, overflowWrap: 'anywhere' });

/** A split navigation item in the narrow-window row: the root link beside its drawer toggle. */
export const navSplit = style({ alignItems: 'center', display: 'inline-flex' });

export const navSplitToggle = style({
  selectors: {
    '&&': {
      alignItems: 'center',
      borderRadius: '0.25rem',
      color: vars.color.muted,
      cursor: 'pointer',
      display: 'inline-flex',
      justifyContent: 'center',
      marginLeft: '0.375rem',
      padding: '0.25rem',
      position: 'relative',
    },
    '&&::before': {
      background: vars.color.selection,
      content: '""',
      height: '0.875rem',
      left: '-0.1875rem',
      position: 'absolute',
      top: '50%',
      transform: 'translateY(-50%)',
      width: '1px',
    },
    '&&::after': {
      content: '""',
      inset: '-0.375rem -0.25rem',
      position: 'absolute',
    },
    '&&[data-active]': { color: vars.color.strong },
    '&&:hover, &&:focus-visible': { background: `color-mix(in srgb, ${vars.color.text} 6%, transparent)`, color: vars.color.strong },
  },
});

/** The topics and tags overlay directly under the navigation row on narrow windows so opening them does not move the page, and are not shown at all on wide ones. */
export const topicsPanel = style({
  '@media': { [wide]: { display: 'none' } },
  left: '1.5rem',
  position: 'absolute',
  right: '1.5rem',
  top: 'calc(100% - 0.5rem)',
  zIndex: 101,
});

/** The scrollable card inside a narrow-window drawer. */
export const topicsPanelList = style({
  background: vars.color.background,
  border: `1px solid ${vars.color.selection}`,
  borderRadius: '0.375rem',
  boxShadow: '0 0.5rem 1.5rem rgb(0 0 0 / 0.15)',
  fontSize: '0.875rem',
  maxHeight: '60svh',
  overflowY: 'auto',
  padding: '0.5rem 0.5rem',
});

/** The narrow-window progress bar: a bar across the width, under the header, as part of the pinned title block, shown below desktop minimap width. */
export const mobileHost = style({
  '@media': { [desktopMinimap]: { display: 'none' } },
  height: '1.5rem',
  margin: '0 0 0.25rem',
  position: 'relative',
});

export const mobileTrack = style({
  selectors: { '&&': { background: vars.color.selection, borderRadius: '0.125rem', height: '0.25rem', left: 0, overflow: 'hidden', position: 'absolute', right: 0, top: '50%', transform: 'translateY(-50%)' } },
});

/** The filled part of the narrow-window bar, from the left down to the reading line. */
export const mobileFill = style({ selectors: { '&&': { background: vars.color.accent, borderRadius: '0.125rem', opacity: 0.55 } } });

/** The whole bar is the button that opens the list of headings. */
export const mobileToggle = style({ background: 'none', border: 0, cursor: 'pointer', inset: 0, padding: 0, position: 'absolute' });

export const mobileTick = style({
  background: vars.color.muted,
  borderRadius: '0.0625rem',
  height: '0.75rem',
  position: 'absolute',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: '0.125rem',
  selectors: {
    '&[data-depth="3"]': { height: '0.5rem' },
    '&[data-depth="4"]': { height: '0.3125rem' },
    '&::before': { content: '""', inset: '-0.5rem -0.75rem', position: 'absolute' },
    '&[data-current="true"]': { background: vars.color.accent },
  },
});

/** Where the headings under the narrow-window bar hang from: the bottom of the pinned title, over the page, so opening them does not move the text. */
export const mobileNames = style({ '@media': { [desktopMinimap]: { display: 'none' } }, left: 0, position: 'absolute', right: 0, top: '100%', zIndex: 6 });

/** The list itself, which a Mantine Collapse opens down from the bar. */
export const mobileNamesList = style({
  background: vars.color.background,
  border: `1px solid ${vars.color.selection}`,
  borderRadius: '0 0 0.375rem 0.375rem',
  boxShadow: '0 0.5rem 1.5rem rgb(0 0 0 / 0.15)',
  fontSize: '0.875rem',
  maxHeight: '50vh',
  overflowY: 'auto',
  padding: '0.5rem 0.75rem',
});

globalStyle(`.${mobileNamesList} .mantine-NavLink-root`, { padding: '0.3125rem 0' });
globalStyle(`.${mobileNamesList} .mantine-NavLink-label`, { fontSize: '0.875rem' });

export const mobileMarker = style({
  background: vars.color.accent,
  borderRadius: '50%',
  boxShadow: `0 0 0 2px ${vars.color.background}`,
  height: '0.625rem',
  pointerEvents: 'none',
  position: 'absolute',
  top: '50%',
  transform: 'translate(-50%, -50%)',
  width: '0.625rem',
});

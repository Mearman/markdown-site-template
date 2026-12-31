import { createVar, globalStyle, keyframes, style } from '@vanilla-extract/css';
import type { StyleRule } from '@vanilla-extract/css';

import { labelPaddingRem, labelTypeRem, labelWidthRem } from '../lib/minimap-label';
import { minimapPhoneStripWidth, minimapTouchTarget, phoneMinimapQuery } from '../lib/minimap';
import { barHeight, contentPadding, mobileHost, mobileNames } from './layout.css';
import { vars } from './theme.css';

/* The minimap drawn with no script at all. It is a copy of the article's own rendered text, so every block lies where the browser laid it out and the headings of the copy are what the outline lists. The copy is scaled to the strip: the article body's height is read from its own view timeline (see `bodyTimeline`), so the copy is as tall as the strip, or as tall as the width's scale allows when the article is too short to fill it, and the box over the part in view is what moves. A line joining a heading to its bar cannot be drawn without script: it needs one box that follows two anchors, and a box follows only one, so the headings of the article are left as they are. */

/** The width the article's body is laid out at, which the copy is laid out at too so its blocks wrap as the article's do: the column, or in a window too narrow for the desktop layout what the page's padding and, once it shows, the navigation column leave of it. */
const column = createVar();
/** The width of the strip: what is drawn at rest. */
const stripWidth = createVar();
/** A device whose pointer can rest over a thing without pressing it. */
const canHover = '(hover: hover)';
const motionOk = '(prefers-reduced-motion: no-preference)';
/** The width of the strip as a multiple of the column. The copy is never drawn wider than this, and short articles are drawn at this scale all the way down. */
const across = `calc(${stripWidth} / ${column})`;
const stripRight = '0px';
const stripBottom = '0px';
/** The height of the strip: what the window leaves from the top of the pinned title (the bar's height) down to the bottom edge. */
const stripHeight = `(100svh - (${barHeight} + ${stripBottom}))`;
/** A tint of the accent over the page: the solid of a heading's label. */
const barFill = `color-mix(in srgb, ${vars.color.accent} 14%, ${vars.color.background})`;

/** How far the timeline of the body, and of the reference list, reaches beyond the window at both ends, so that it is under way, and its two values are meaningful, however far down the article the subject is: a view timeline holds its starting values until the subject comes into view, and those divide nothing by nothing. The reach is added to the distance travelled and to both ends of the journey, and taken off again where each is read. */
const timelineReach = '100000px';

/**
 * The name of the view timeline of the article body, in which the body moves past the window. It lets the page work out the body's height with no script: one value runs from 0, one reach (`timelineReach`) before the body's top meets the window's bottom edge, in pixels travelled (`travelled`), and another runs from 0 to 1 over the same journey (`journey`), which is the distance over the body's height plus the window's plus twice the reach. Their ratio is that sum, so the body's height is the ratio less the window's and less twice the reach, exact at every scroll position.
 */
const bodyTimeline = '--minimap-body';
/** The end of the keyframes of the two timelines, and the length of the range they run over, so that the value animated is the pixels the timeline has run. It must be more than the height of what a timeline follows, plus the window's, plus twice `timelineReach`. */
const farEnough = '1000000px';
/** How much of the swell an item has taken, from 0 to 1: it sets how solid an item's bar is and how thick a heading's line. Set on the `::after` of an item, which is the one place it is read: a pseudo-element takes no registered property that does not inherit from its item, so it is set there. Width is not read from it: while the strip is open, an item's width follows the size of its label. */
const wave = createVar({ inherits: false, initialValue: '0', syntax: '<number>' });
/** Pixels the timeline has run: the distance the body's top has travelled up from the window's bottom edge, and the reach before that. */
const travelled = createVar({ inherits: true, initialValue: '0px', syntax: '<length>' });
/** The fraction of the body's journey past the window that has been made. */
const journey = createVar({ inherits: true, initialValue: '1', syntax: '<number>' });
const travel = keyframes({ from: { vars: { [travelled]: '0px' } }, to: { vars: { [travelled]: farEnough } } });
const progress = keyframes({ from: { vars: { [journey]: '0' } }, to: { vars: { [journey]: '1' } } });
/** The height of the article body. */
const bodyHeight = `calc(${travelled} / ${journey} - 100dvh - 2 * ${timelineReach})`;
/** How far the body's top has travelled up from the window's bottom edge, which is negative while the body is still below it. */
const bodyTravelled = `calc(${travelled} - ${timelineReach})`;

/** The view timeline of the reference list at the foot of the article, read in the same way as the body's to find how tall the list is. A post with no references has no such timeline, and the two values keep their starting ones, which give a height below nothing. */
const referencesTimeline = '--minimap-references';
const referencesTravelled = createVar({ inherits: true, initialValue: '0px', syntax: '<length>' });
const referencesJourney = createVar({ inherits: true, initialValue: '1', syntax: '<number>' });
const travelReferences = keyframes({ from: { vars: { [referencesTravelled]: '0px' } }, to: { vars: { [referencesTravelled]: farEnough } } });
const progressReferences = keyframes({ from: { vars: { [referencesJourney]: '0' } }, to: { vars: { [referencesJourney]: '1' } } });
/** The height of the reference list, or nothing when there is none. */
const referencesHeight = `max(0px, calc(${referencesTravelled} / ${referencesJourney} - 100dvh - 2 * ${timelineReach}))`;
/** The height of what the copy draws: the body less its reference list, which is a long run of entries nobody navigates by and takes no room in the strip. */
const copyHeight = `calc(${bodyHeight} - ${referencesHeight})`;
/** How much of its height the copy is drawn at: the strip's height over the copy's, and never more than the scale at which the strip is as wide as the column. */
const fit = createVar();

/* The body and its reference list move on timelines of their own, which the minimap, beside them in the article, follows. */
globalStyle('article:has(> [data-css-minimap])', { timelineScope: `${bodyTimeline}, ${referencesTimeline}` });
globalStyle('article:has(> [data-css-minimap]) [data-article-body]', { viewTimeline: `${bodyTimeline} block -${timelineReach}` });
globalStyle('article:has(> [data-css-minimap]) [data-article-body] > section[data-footnotes] > ol', { viewTimeline: `${referencesTimeline} block -${timelineReach}` });

/* What the minimap needs of the browser: view timelines, a length divided by a length as a number in a scale, and anchor positioning for the items. Where any is missing the minimap is not drawn at all. */
const supported = '(animation-timeline: view()) and (scale: calc(1px / 1px)) and (anchor-name: --a)';

/** The wrapper of everything the CSS minimap draws; it takes no room and is hidden in print, and wherever scroll timelines or anchors are missing. */
export const cssMinimap = style({
  animationDuration: 'auto',
  animationFillMode: 'both',
  animationName: `${travel}, ${progress}, ${travelReferences}, ${progressReferences}`,
  animationRange: `cover 0px cover ${farEnough}, cover 0% cover 100%, cover 0px cover ${farEnough}, cover 0% cover 100%`,
  animationTimeline: `${bodyTimeline}, ${bodyTimeline}, ${referencesTimeline}, ${referencesTimeline}`,
  animationTimingFunction: 'linear',
  display: 'none',
  vars: { [column]: vars.space.column, [fit]: `min(${across}, calc(${stripHeight} / ${copyHeight}))`, [stripWidth]: '3rem' },
  '@media': { screen: { '@supports': { [supported]: { display: 'block' } } }, [phoneMinimapQuery]: { vars: { [column]: `min(${vars.space.column}, calc(100vw - 2 * ${contentPadding}))`, [stripWidth]: `${String(minimapPhoneStripWidth)}px` } } },
});
/* Once the navigation column stands beside the article, at the theme's `sm` breakpoint, it takes its width from the article too. */
globalStyle(`.${cssMinimap}`, { '@media': { [`${phoneMinimapQuery} and (min-width: 48em)`]: { vars: { [column]: `min(${vars.space.column}, calc(100vw - ${vars.space.navWidth} - 2 * ${contentPadding}))` } } } });

/* Where the minimap is drawn it is the way round the article in a narrow window too, so the progress bar and its list of headings are left out. A browser that cannot draw the minimap keeps them. */
globalStyle(`article:has(> .${cssMinimap}) .${mobileHost}, article:has(> .${cssMinimap}) .${mobileNames}`, { '@supports': { [supported]: { display: 'none' } } });

/** The strip's stacking level: above the article's pinned headings and title, so a label opening over them is read, and below the header bar. */
const stripLevel = 6;

/** The strip the copy is drawn in, fixed to the right edge of the window, from the height of the bar down and so beside the pinned title. Bars open leftwards past it, so it clips nothing. */
export const cssStrip = style({
  bottom: stripBottom,
  position: 'fixed',
  right: stripRight,
  top: barHeight,
  width: stripWidth,
  zIndex: stripLevel,
});

/** What a finger taps to open the shut strip, where no pointer can rest over it: it lies under the items, which take no pointer until the strip is open. */
export const cssTap = style({ '@media': { [canHover]: { display: 'none' } }, background: 'none', border: 'none', bottom: 0, left: `min(0px, calc(${stripWidth} - ${String(minimapTouchTarget)}px))`, padding: 0, position: 'absolute', right: 0, top: 0 });
/** Whether the strip has been tapped open, held as an open popover so that a tap anywhere else shuts it with no script. It draws nothing. */
export const cssTapState = style({ background: 'none', border: 'none', height: 0, overflow: 'hidden', padding: 0, pointerEvents: 'none', width: 0 });

/** The copy, laid out as tall as the article body less its reference list and drawn scaled down to the strip: as wide as the strip, as tall as the strip when the article is too long for it at the width's scale. */
export const cssCopyFrame = style({
  position: 'relative',
  scale: `${across} ${fit}`,
  transformOrigin: '0 0',
  width: column,
});

/** The copy of the article, laid out at the article's own width. */
export const cssCopy = style({ width: column });


/* The copy is only where the items are: it is laid out as the article is, and never seen. It is made transparent, not hidden: an element anchored to a hidden anchor is not drawn, so a copy hidden with `visibility` would hide every item, and `display` would take away the boxes the items are anchored to. */
globalStyle(`.${cssCopy}.${cssCopy}`, { opacity: 0, pointerEvents: 'none' });
globalStyle(`.${cssCopy}.${cssCopy} *`, { pointerEvents: 'none' });
/* The reference list is left out of the copy, so it takes no room in the strip. Its heading stays, a heading like any other. It is squeezed to no height and not removed, so the margin above it stays as it does in the article, and the copy is exactly the article less the height of the list. */
globalStyle(`.${cssCopy}.${cssCopy} > section[data-footnotes] > :not(h2, h3, h4)`, { height: 0, marginBottom: 0, overflow: 'hidden' });
/* A heading of the copy is only a place for its bar: the article's rule that pins a heading under the title does not apply, so it lies where the article lays it out. */
globalStyle(`.${cssCopy}.${cssCopy} :is(h2, h3, h4)`, { position: 'relative', top: 'auto' });

/** How long a bar and a label take to follow the swell. */
const swellTime = '200ms';
/** How long the strip takes to open or shut, and the curve it follows, gentle at both ends so nothing starts or stops with a jolt. */
const openTime = '240ms';
const openEase = 'cubic-bezier(0.4, 0, 0.2, 1)';
/** How long the pointer has to stay on the strip before it opens, so passing over it opens nothing, and how long after leaving before it shuts, so a slip off its edge does not shut it. */
const openDelay = '120ms';
const shutDelay = '150ms';
/** Which of those two delays applies now, so that everything that moves waits alike. */
const moveDelay = createVar({ inherits: true, initialValue: '0s', syntax: '<time>' });

/**
 * The transition of the properties that opening and shutting change.
 * @param properties - The CSS properties.
 * @returns The `transition` value.
 */
function moves(...properties: readonly string[]): string {
  return properties.map((property) => `${property} ${openTime} ${openEase} ${moveDelay}`).join(', ');
}

/** Where an item stands among the headings: a heading's own number, a fraction for a block between two headings, and the number of the item pointed at, which the group holds. Their difference is how far an item is from the pointer. */
const itemPlace = createVar();
const itemHotPlace = createVar({ inherits: true, initialValue: '100000', syntax: '<number>' });
/** How many lines all the headings' labels run to together, which the group holds. */
const labelTotal = createVar();
/** How many label lines stand above an item or a label, which moves it down while the strip is open, and how many a label itself runs to. */
const labelsAbove = createVar();
const labelOwn = createVar();
/** 1 while the strip is open and 0 while it is shut. It switches at once: what moves is transitioned on each element, as a transform the compositor can run on its own. A variable animated on the sheet would restyle everything it reaches on every frame, and a restyle of an anchored element lays the strip out again. */
const openness = createVar({ inherits: true, initialValue: '0', syntax: '<number>' });
/* The copy takes no part in opening and shutting, so the clock stops at it and its elements are not restyled by each frame. */
globalStyle(`.${cssCopyFrame}`, { vars: { [openness]: '0' } });

/** 1 once the strip has started to open, so nothing swells during the delay before it does, when only the strip's width of each bar is in the window and a swell would push it out past the strip. */
const swells = createVar({ inherits: true, initialValue: '0', syntax: '<number>' });
/** 1 on the label of the heading whose bar has keyboard focus, which its bar inherits. */
const itemFocused = createVar({ inherits: true, initialValue: '0', syntax: '<number>' });

/**
 * The name of a custom property from the reference to it that `createVar` returns, which the generated style declares it by.
 * @param reference - A `var(--name)` reference.
 * @returns The name, `--name`.
 */
function nameOf(reference: string): string {
  const name = /^var\((--[^),]+)\)$/u.exec(reference)?.[1];
  if (name === undefined) {
    throw new Error(`${reference} is not a reference to a custom property`);
  }

  return name;
}

/** The names of the custom properties that `itemPlaces` writes, as the stylesheet declares them, for it to be given. */
export const itemPlaceNames = { before: nameOf(labelsAbove), focused: nameOf(itemFocused), hotPlace: nameOf(itemHotPlace), lines: nameOf(labelTotal), own: nameOf(labelOwn), place: nameOf(itemPlace) };

/** The place that no item has, which the group holds while none is pointed at, so the swell reaches nothing. */
const nowhere = '100000';

/** The size of a label's type, and its leading as a multiple of it. Where the strip is too short for every label's lines, the type is made smaller so that all of them fit. */
const labelType = `${String(labelTypeRem)}rem`;
const labelLeading = '1.6';

/** The width every label is laid out at, so a heading longer than it runs on to a second line whatever the heading says. Every label's box and every open bar is this wide out of the pointer's reach, so the open strip has a straight edge, which bulges smoothly round the pointer as `labelScale` grows. */
const labelWidth = `${String(labelWidthRem)}rem`;
/** The width of a label's text, in ems of the label's own type, so it wraps into the same lines at every size the type is drawn at. A width fixed in rems would let a heading on two lines go back to one as its type shrank, and the label would halve in height in one frame. */
const labelText = `${String((labelWidthRem - 2 * labelPaddingRem) / labelTypeRem)}em`;
/** The share of the strip the labels may take between them, at most, so the blocks always keep the rest. */
const labelShare = '0.8';
/** The height of one line of a label: its full leading, or less where all the labels' lines would take more than their share of the strip, so that every heading is always listed. The type shrinks with it. */
const labelLine = createVar();
/** The height the copy is drawn at in the strip. */
const drawnHeight = `min(calc(${copyHeight} * ${across}), ${stripHeight})`;
/** How much of its height the drawing keeps while the strip is open: all of it where the strip has room for the labels as well, and otherwise what is left of the strip once they have theirs. */
const squash = createVar();
/** What a distance down the strip is multiplied by, as it stands between shut and open. */
const stretch = `calc(1 - ${openness} * (1 - ${squash}))`;
/** How far an item is moved down to make room for the labels above it. */
const movedDown = `calc(${openness} * ${labelsAbove} * ${labelLine})`;

/** How much of the copy's end the part in view rests on once there is nothing more of the copy to read: enough to hold the heading of the reference list. */
const restHeight = '4rem';
/** Where the part of the article that can be read begins and ends in the shut drawing: the copy's own distances, at the scale it is drawn down the strip. It runs from below the header bar and the pinned title, which cover the top of the window, to the window's bottom edge. It begins at the copy's head while the article's head is still in the window, and while the reference list, which the copy leaves out, is read it rests on the last `restHeight` of the copy, which holds that list's heading. */
const viewFrom = createVar();
const viewTo = createVar();
const viewPlace = { [viewFrom]: `calc(max(0px, min(${bodyTravelled} - 100dvh + ${barHeight} + var(--sticky-title-height, 4rem), ${copyHeight} - ${restHeight})) * ${fit})`, [viewTo]: `calc(max(0px, min(${bodyTravelled}, ${copyHeight})) * ${fit})` };
/** What moves a bar or a label sideways: shut, only its first `stripWidth` is in the window, and the rest lies past the window's edge; open, all of it is in. */
const slideAside = `calc((1 - ${openness}) * (${String(labelWidthRem)}rem - ${stripWidth}))`;
/** The items of the minimap, over the copy, in the strip. The group is not positioned, so the containing block of its items' places is the strip, which holds the copy and its anchors too. */
export const cssItems = style({
  vars: { [itemHotPlace]: nowhere, [moveDelay]: shutDelay, ...viewPlace, [labelLine]: `min(calc(${labelType} * ${labelLeading}), calc(${stripHeight} * ${labelShare} / ${labelTotal}))`, [squash]: `clamp(0, calc((${stripHeight} - ${labelTotal} * ${labelLine}) / ${drawnHeight}), 1)` },
});

/* The page's own colour behind everything the strip draws, as tall as the drawing and as wide as a label, so no text of the article shows through the gaps between bars and labels. It moves aside as they do. It takes no pointer, so what lies under it does as before. */
globalStyle(`.${cssItems}::before`, {
  background: vars.color.background,
  content: '""',
  height: `calc(${drawnHeight} * ${squash} + ${labelTotal} * ${labelLine})`,
  pointerEvents: 'none',
  position: 'absolute',
  right: 0,
  top: 0,
  transform: `translateX(${slideAside})`,
  width: labelWidth,
  '@media': { [motionOk]: { transition: moves('transform', 'height') } },
});

/** How much thicker a heading's line grows when the pointer is on it. A neighbour takes a share of it. */
const waveThickness = '4px';
/**
 * Eases a share from 0 to 1 so that its slope is nil at both ends, which leaves no point at the item pointed at and none where the swell dies away, and the sizes either side of the pointer change by gentle steps.
 * @param share - A reference to a number from 0 to 1.
 * @returns The CSS expression of the eased share.
 */
function eased(share: string): string {
  return `calc(${share} * ${share} * (3 - 2 * ${share}))`;
}

/** How many headings either side of the one pointed at the swell reaches: the size of a label and of its bar, the thickness of a heading's line and the solidity of a block all follow it, along one curve. It is counted in headings, not items, since the blocks between two headings are many or few and would make the sizes jump. */
const labelSpan = '4';
const labelNear = createVar();
/** How near a heading is to the pointer, from 1 at the heading pointed at to nothing at the span. An item and its label are not inside one another, so each works it out from its own number, and both write it as `labelNear`. */
const labelNearness = `max(0, 1 - abs(${itemPlace} - ${itemHotPlace}) / ${labelSpan})`;
/** How a bar and a label ease out: quickly at first, settling gently, so a size that follows the pointer neither lags nor jolts. */
const easeOut = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** How solid a block's bar is at rest, and how much more solid it gets, in all, when the pointer is on it. */
const blockRest = '0.35';
const blockGain = '0.4';
/** How solid a heading's line is in the shut drawing. */
const lineRest = '0.8';
/** The stacking level of a heading's line, which stands above the blocks, which have none. */
const lineLevel = 1;
/** The stacking level of a label: above the headings' lines, inside the strip. */
const labelLevel = String(lineLevel + 1);

/** How far below its own edge an item takes the pointer, so that the gap the copy's margins leave between it and the next item is not a place with no item to point at: over it the swell would fall back to rest. More than the widest gap in the published posts, about 3 pixels at the copy's largest scale, and with room for two headings in a row, which the markup allows and whose lines lie further apart than a block and its next item: the reach is harmless past the gap, since the next item comes later in the group and paints, and takes the pointer, above it. */
const gapReach = '8px';

/** How tall a heading's line is, and what it draws, when the pointer is away. The line it draws grows by `waveThickness` when the pointer is on it. */
const lineThickness = '2px';

/** The size of a bar and of a label under the pointer, as a multiple of the size of those out of its reach. The size falls from this to 1 by how many headings an item is from the one pointed at, along the same curve for bars and labels. */
const labelZoom = '1.25';
/* Written out from `labelNear`, which a label inherits, since `wave` is set on the `::after` of an item alone. */
const labelScale = `calc(1 + (${labelZoom} - 1) * ${eased(labelNear)} * ${swells})`;

/* Each thing drawn is three boxes. Its place is anchored to its element in the copy and never changes with the strip opening or shutting. Inside it, the box that moves, which is not anchored, so the compositor can move it: a browser lays every anchored box out again on each frame that moves one, or moves what holds its anchor. Inside that, what is drawn and takes the pointer. */

/** How long a bar stays anchored: the top of the strip down to where its element ends. Its width is its element's height, which the box of the bar takes for its own by being square. */
const spanPlace = { bottom: 'anchor(bottom)', position: 'absolute', right: 0, top: 0, width: 'max(1px, anchor-size(height))' } as const;

/** The place of an item's bar, or of the line and label of a heading, which end at the heading's middle. */
export const cssPlace = style({
  ...spanPlace,
  pointerEvents: 'none',
  selectors: { '&[data-kind="heading"]': { bottom: 'anchor(center)', width: stripWidth } },
});

/** What moves as the strip opens: it is as tall as its place, so scaled from its top it takes each point of the strip above and including the item to where the squash puts it, and the labels above push it down, all evenly through the movement. */
export const cssMover = style({
  inset: 0,
  position: 'absolute',
  transform: `translate(${slideAside}, ${movedDown}) scaleY(${stretch})`,
  transformOrigin: '100% 0',
  '@media': { [motionOk]: { transition: moves('transform') } },
  /* A heading's line and label keep their height: they are moved to their heading's place and not scaled. */
  selectors: { [`[data-kind="heading"] > &`]: { transform: `translate(${slideAside}, calc(${movedDown} - ${openness} * (1 - ${squash}) * 100%))` } },
});

/** An item of the strip: a place to point at, on the strip's right edge. A block draws its `::after`, a bar as wide as a label and as tall as its element, which swells near the pointer and grows more solid along one smooth curve. A heading draws nothing, since its label is its line. Its `::before` is the part of the item that takes the pointer and is not drawn: the width a label opens to and the gap below. */
export const cssItem = style({
  aspectRatio: '1',
  bottom: 0,
  display: 'block',
  pointerEvents: 'auto',
  position: 'absolute',
  right: 0,
  vars: { [labelNear]: labelNearness },
  width: '100%',
  selectors: {
    '&[data-kind="heading"]': { aspectRatio: 'auto', bottom: 'auto', height: `calc(${lineThickness} + ${gapReach})`, marginTop: `calc(-1 * ${lineThickness} / 2)`, top: '100%' },
    '&::before': { bottom: `-${gapReach}`, content: '""', position: 'absolute', right: 0, top: 0, width: labelWidth },
    '&[data-kind="heading"]::before': { bottom: `calc(${gapReach} - ${waveThickness} / 2)`, top: `calc(-1 * ${waveThickness} / 2)`, zIndex: lineLevel },
    '&[data-kind="block"]::after': { background: `color-mix(in srgb, ${vars.color.muted} calc((${blockRest} + ${wave} * ${swells} * ${blockGain}) * 100%), ${vars.color.background})`, bottom: 0, content: '""', pointerEvents: 'none', position: 'absolute', right: 0, scale: `${labelScale} 1`, top: 0, transformOrigin: '100% 50%', vars: { [wave]: eased(labelNear) }, width: labelWidth },
  },
  '@media': { [motionOk]: { selectors: { '&::after': { transition: `scale ${swellTime} ${easeOut}, background-color ${swellTime} ${easeOut}` } } } },
});

/** Where a label and its slice of tint are laid out: at the foot of the box that moves them, which is their heading's middle, with the line of the shut strip centred on it. */
const labelPlace = {
  height: `calc(${labelOwn} * ${labelLine})`,
  marginTop: `calc(-1 * ${lineThickness} / 2)`,
  position: 'absolute',
  right: 0,
  top: '100%',
  width: labelWidth,
} as const;

/** The gap left between the backgrounds of two labels that stand against one another. */
const labelGap = '1px';
/** How thick the ring round the label of a focused bar is. */
const focusRing = '2px';
/** A clip that leaves of a label only the heading's line while the strip is shut, and all of it once open. */
const lineToLabel = `inset(0 0 calc((1 - ${openness}) * (100% - ${lineThickness})) 0)`;

/** A heading's label, which is also its line in the shut strip, and links to the heading. Only what its box draws takes the pointer, so while shut it is pointed at only on the line. */
export const cssLabel = style({ ...labelPlace, display: 'block', pointerEvents: 'none', textDecoration: 'none' });

/** The box of a label: a heading's line while the strip is shut, and the solid bar holding the heading's text, the same width as every other, while it is open. */
export const cssLabelBox = style({
  background: `color-mix(in srgb, ${barFill} calc(${openness} * 100%), color-mix(in srgb, ${vars.color.strong} calc(${lineRest} * 100%), ${vars.color.background}))`,
  clipPath: lineToLabel,
  color: vars.color.strong,
  display: 'block',
  fontSize: `calc(${labelLine} / ${labelLeading})`,
  height: `calc(100% - ${labelGap})`,
  lineHeight: labelLeading,
  outline: `calc(${itemFocused} * ${focusRing}) solid ${vars.color.accent}`,
  outlineOffset: `-${focusRing}`,
  overflow: 'hidden',
  /* The room left of the text takes up whatever the text's width does not, so the box is as wide as the label's at every size of type. */
  paddingInline: `calc(${labelWidth} - ${labelText} - ${String(labelPaddingRem)}rem) ${String(labelPaddingRem)}rem`,
  pointerEvents: 'auto',
  scale: labelScale,
  textAlign: 'right',
  /* Glyph widths scale evenly with the type, with no rounding to whole pixels, so the lines break alike at every size. */
  textRendering: 'geometricPrecision',
  transformOrigin: '100% 50%',
  '@media': { [motionOk]: { transition: `scale ${swellTime} ${easeOut}, ${moves('clip-path', 'background-color')}` } },
});

/* A label's nearness is worked out from its own number. The nearer label stands over the further, as each grows past its place. */
globalStyle(`.${cssLabel}`, { vars: { [labelNear]: labelNearness } });
globalStyle(`.${cssItems} > [data-minimap-label]`, { vars: { [labelNear]: labelNearness }, zIndex: `calc(${labelLevel} + ${labelNear} * ${labelSpan})` });

/** How steeply a comparison of two lengths turns from no to yes: a thousandth of a pixel decides it. */
const pointedSlope = '1000';
/** For a heading's slice of tint: the middle of its heading and the top of the next heading, which ends its section; for a block's, its top and bottom. The markup gives them for the article. */
const sliceFrom = createVar();
const sliceTo = createVar();
/** What the markup needs to give them. */
export const slicePlaces = { from: nameOf(sliceFrom), to: nameOf(sliceTo) };
/** 1 where what a slice tints is in the part in view, and 0 otherwise. A heading stands for its section, so its label is tinted while any of the section is in view, and a block while any of it is. */
const sliceInView = `(clamp(0px, (${viewTo} - ${sliceFrom}) * ${pointedSlope}, 1px) / 1px) * (clamp(0px, (${sliceTo} - ${viewFrom} - 1px) * ${pointedSlope}, 1px) / 1px)`;
/** How far down a slice is moved to be out of sight. */
const outOfSight = '1000000px';

/** The place of a slice of the tint over the part in view, one for each item: that of the item's bar or label, pushed out of sight while the item is not in the part in view. */
export const cssViewPlace = style({
  ...spanPlace,
  pointerEvents: 'none',
  top: `calc(${outOfSight} * (1 - ${sliceInView}))`,
  zIndex: `calc(${labelLevel} + ${labelSpan} + 1)`,
  /* An anchor inside `sliceInView` is measured from the edge of the property it is written in, so it is written in `top` alone. Pushed past its bottom, a place has no height and is out of sight. */
  selectors: { '&[data-kind="heading"]': { bottom: 'anchor(center)', width: stripWidth } },
});

/** The tint itself, the shape of the bar or the label under it, so it moves and swells exactly as that does. */
export const cssViewSlice = style({
  aspectRatio: '1',
  bottom: 0,
  position: 'absolute',
  right: 0,
  width: '100%',
  selectors: {
    '&[data-kind="heading"]': { ...labelPlace, aspectRatio: 'auto', bottom: 'auto' },
    '&::after': { background: vars.color.selection, borderInlineStart: `1px solid ${vars.color.accent}`, bottom: 0, boxSizing: 'border-box', content: '""', position: 'absolute', right: 0, scale: `${labelScale} 1`, top: 0, transformOrigin: '100% 50%', vars: { [labelNear]: labelNearness }, width: labelWidth },
    /* A label swells in height as well as width. */
    '&[data-kind="heading"]::after': { bottom: labelGap, clipPath: lineToLabel, scale: labelScale },
  },
  '@media': { [motionOk]: { selectors: { '&::after': { transition: `scale ${swellTime} ${easeOut}` }, '&[data-kind="heading"]::after': { transition: `scale ${swellTime} ${easeOut}, ${moves('clip-path')}` } } } },
});

/** The strip while it is open by a tap or the keyboard. */
const openedByPress = `.${cssStrip}:has(.${cssTapState}:popover-open, .${cssItem}:focus-visible)`;
/** The strip while it is open by the pointer: while one of its items or labels is pointed at, and not merely while the pointer is over the empty part of the strip below a short article's drawing. */
const openedByPointer = `.${cssStrip}:has(.${cssItem}:hover, a:hover)`;

/**
 * Styles parts of the strip while it is open. A pointer opens it only where one can hover, since a tap leaves what it touched hovered.
 * @param parts - The selectors inside the strip.
 * @param rule - What they are given.
 * @param media - A further condition, if any.
 */
function whenOpen(parts: readonly string[], rule: StyleRule, media?: string): void {
  const inStrip = (strip: string): string => parts.map((part) => `${strip} ${part}`).join(', ');
  globalStyle(inStrip(openedByPress), media === undefined ? rule : { '@media': { [media]: rule } });
  globalStyle(inStrip(openedByPointer), { '@media': { [media === undefined ? canHover : `${canHover} and ${media}`]: rule } });
}

/* Everything that moves waits, takes and eases alike (`moves`), so it stays together. The swell starts as the strip starts to open. The item pointed at is let go as the strip starts to shut, so the swell dies away with it. */
globalStyle(`.${cssItems}`, { '@media': { [motionOk]: { transition: `${nameOf(itemHotPlace)} 0s linear ${shutDelay}, ${nameOf(swells)} 0s linear ${shutDelay}` } } });
whenOpen([`.${cssItems}`], { vars: { [moveDelay]: openDelay, [openness]: '1' } });
whenOpen([`.${cssItems}`], { vars: { [swells]: '1' } });
whenOpen([`.${cssItems}`], { transition: `${nameOf(itemHotPlace)} 0s, ${nameOf(swells)} 0s linear ${openDelay}` }, motionOk);

/* Where nothing hovers, a tap on the shut strip opens it and does not follow the sliver of a link it lands on. The change is held back both ways: a tap on a link shuts the tap state as the finger lifts, before the click is sent, so the link has to go on taking the pointer until the click has reached it. */
globalStyle(`.${cssItem}, .${cssLabelBox}`, { '@media': { '(hover: none)': { pointerEvents: 'none', transition: `pointer-events 0s linear ${shutDelay} allow-discrete` } } });
whenOpen([`.${cssItem}`, `.${cssLabelBox}`], { pointerEvents: 'auto' });

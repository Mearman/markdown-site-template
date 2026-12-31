import { globalStyle, style, styleVariants } from '@vanilla-extract/css';

import { KIND_BODIES } from '../lib/graph-bodies';
import type { Border } from '../lib/graph-bodies';
import { LABEL_SIZE } from '../lib/graph-typography';

import { BODY_TINT, kindColours } from './graph-colours';

import { barHeight } from './layout.css';
import { vars } from './theme.css';

/**
 * The navbar's width where the app shell shows it beside the page, and nothing where it is hidden: Mantine's AppShell sets this variable for the same breakpoint at which it hides the navbar.
 */
export const navbarOffset = 'var(--app-shell-navbar-offset)';

/**
 * The drawing fills the window below the header bar and beside the navbar, covering the page's own columns, so the page is the graph and nothing else. It starts where the navbar ends, so the navbar, drawn above it, hides none of the drawing, and the view box fits and centres the drawing in what is left.
 */
export const surface = style({
  background: vars.color.background,
  bottom: 0,
  cursor: 'grab',
  height: `calc(100svh - ${barHeight})`,
  left: navbarOffset,
  position: 'fixed',
  right: 0,
  top: barHeight,
  touchAction: 'none',
  /* An SVG is a replaced element, so a fixed one takes its width from this, not from its left and right offsets. */
  width: `calc(100% - ${navbarOffset})`,
  zIndex: 4,
});

export const node = style({ cursor: 'pointer', outline: 'none' });

/** An edge the reader can select: the visible line and a wider invisible one to hit. */
export const edgeItem = style({ cursor: 'pointer', outline: 'none' });

/* How wide, in CSS pixels at every zoom, the invisible line is that takes a pointer or a tap on an edge: a finger's width less the gap to the next track, so an edge one pixel wide can be chosen. */
const EDGE_HIT_WIDTH = 12;

/** The invisible line along an edge that takes its pointer and touch input. */
export const edgeHit = style({ fill: 'none', pointerEvents: 'stroke', stroke: 'transparent', strokeWidth: EDGE_HIT_WIDTH, vectorEffect: 'non-scaling-stroke' });

/* How much of its opacity a node or edge keeps while a selection it is not part of is shown. */
const DIMMED = 0.2;
/* How wide, in CSS pixels, a selected or related edge is drawn. */
const RELATED_EDGE_WIDTH = 2.5;

/* While a node or edge is selected, everything it does not connect to dims, related edges thicken in their destination kind's colour, and a selected, hovered or focused item highlights in the accent colour. */
globalStyle(`${surface}[data-selection] [data-related="false"]`, { opacity: DIMMED });

/* Each border style's width in CSS pixels and dash pattern: the border keeps its width at every zoom, as an edge does, so a body's outline stays visible at the site map's fitted zoom, and a heavy border stays twice a thin one. */
const borders = {
  dashed: { strokeDasharray: '6 4', strokeWidth: 1.5 },
  thick: { strokeWidth: 3 },
  thin: { strokeWidth: 1.5 },
} as const satisfies Record<Border, { readonly strokeDasharray?: string; readonly strokeWidth: number }>;

/* How much of the selection colour a hovered or focused body takes. */
const FOCUS_TINT = 0.35;

/* Mantine's dark scheme, which the site's tokens follow too (theme.css.ts). */
const darkScheme = ':root[data-mantine-color-scheme="dark"] &';

/** Each destination kind's edge: stroked in that kind's colour for the active colour scheme. */
export const edge = styleVariants(kindColours, ({ dark, light }) => ({
  fill: 'none',
  selectors: { [darkScheme]: { stroke: dark } },
  stroke: light,
  strokeLinejoin: 'round',
  strokeWidth: 1,
  vectorEffect: 'non-scaling-stroke',
}));

globalStyle(`${surface}[data-selection] ${edgeItem}[data-related="true"] path[data-from]`, { strokeWidth: RELATED_EDGE_WIDTH });
globalStyle(`${edgeItem}[aria-pressed="true"] path[data-from], ${edgeItem}:focus-visible path[data-from], ${edgeItem}:hover path[data-from]`, { stroke: vars.color.accent, strokeWidth: RELATED_EDGE_WIDTH });

/** Each kind's body: its border in the kind's colour and style, and its fill a tint of that colour or the page colour, as `KIND_BODIES` gives them; a hovered or focused body takes a tint of the selection colour, light enough that its label still reads clearly. */
export const body = styleVariants(kindColours, ({ dark, light }, kind) => {
  const { border, fill } = KIND_BODIES[kind];
  const tinted = fill === 'tint';

  return {
    ...borders[border],
    fill: tinted ? light : vars.color.background,
    fillOpacity: tinted ? BODY_TINT : 1,
    selectors: {
      [`${node}:hover &, ${node}:focus-visible &`]: { fill: vars.color.selection, fillOpacity: FOCUS_TINT },
      [darkScheme]: { fill: tinted ? dark : vars.color.background, stroke: dark },
    },
    stroke: light,
    vectorEffect: 'non-scaling-stroke',
  };
});

/** The creases a body draws inside its outline, in its kind's colour. */
export const bodyDetail = styleVariants(kindColours, ({ dark, light }) => ({ fill: 'none', pointerEvents: 'none', selectors: { [darkScheme]: { stroke: dark } }, stroke: light, strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke' }));

/** A node's label. Its text scales exactly with the drawing: Chromium otherwise lays out text drawn a pixel or two tall at a rounded-up font size, so at the whole-map fit on a phone a wrapped title is drawn taller than the body sized for it. */
export const nodeText = style({ fill: vars.color.text, fontSize: LABEL_SIZE, pointerEvents: 'none', textRendering: 'geometricPrecision' });

/** Tint opacity of a subgraph background fill; subtle enough that deep nested levels preserve AA text and graphic contrast. */
export const SUBGRAPH_TINT = 0.02;

const SUBGRAPH_BORDER_WIDTH = 1.25;

/** A nested subgraph container group; pointer-events disabled so pan/click falls through to nodes and background. */
export const subgraph = style({ pointerEvents: 'none' });

/** The bounding rectangle of a subgraph container. */
export const subgraphBox = style({ fill: vars.color.muted, fillOpacity: SUBGRAPH_TINT, stroke: vars.color.muted, strokeWidth: SUBGRAPH_BORDER_WIDTH, vectorEffect: 'non-scaling-stroke' });

/** The passive background fill of a merged subgraph-node container. */
export const subgraphMergedFill = style({ fill: vars.color.muted, fillOpacity: SUBGRAPH_TINT, pointerEvents: 'none' });

/** The interactive outline path of a merged subgraph-node container, stroked in its kind's border and colour. */
export const subgraphNodeBody = styleVariants(kindColours, ({ dark, light }, kind) => ({
  ...borders[KIND_BODIES[kind].border],
  fill: 'none',
  pointerEvents: 'stroke',
  selectors: {
    [`${node}:hover &, ${node}:focus-visible &`]: { stroke: vars.color.accent },
    [darkScheme]: { stroke: dark },
  },
  stroke: light,
  vectorEffect: 'non-scaling-stroke',
}));

/** The wider invisible stroke around a merged subgraph-node's outline for pointer selection. */
export const subgraphNodeHit = style({ fill: 'none', pointerEvents: 'stroke', stroke: 'transparent', strokeWidth: EDGE_HIT_WIDTH, vectorEffect: 'non-scaling-stroke' });

/** The header pill hit area of a merged subgraph-node container. */
export const subgraphNodeHeaderHit = style({
  fill: 'transparent',
  pointerEvents: 'all',
  selectors: { [`${node}:hover &, ${node}:focus-visible &`]: { fill: vars.color.selection, fillOpacity: FOCUS_TINT } },
});

/** A subgraph's top-left header label. */
export const subgraphText = style({ fill: vars.color.muted, fontSize: LABEL_SIZE, fontWeight: 600, pointerEvents: 'none', textRendering: 'geometricPrecision' });

/** A merged subgraph-node's top-left header label. */
export const subgraphNodeText = style({ fill: vars.color.text, fontSize: LABEL_SIZE, fontWeight: 600, pointerEvents: 'none', textRendering: 'geometricPrecision' });

/* How wide, in CSS pixels, the outline of a selected node is drawn. */
const SELECTED_BORDER_WIDTH = 3;

globalStyle(`${node}[aria-pressed="true"] path[data-body]`, { stroke: vars.color.accent, strokeWidth: SELECTED_BORDER_WIDTH });
globalStyle(`${subgraph}[data-related="false"] ${node}[data-related="false"]`, { opacity: 1 });

/** The panel that names what the map's selection connects to: over the map's lower right corner, or across its foot on a phone, scrolling when long. */
export const panel = style({
  background: vars.color.background,
  color: vars.color.text,
  border: `1px solid ${vars.color.muted}`,
  borderRadius: '0.5rem',
  bottom: '0.75rem',
  maxHeight: '40svh',
  maxWidth: 'calc(100% - 1.5rem)',
  overflowY: 'auto',
  padding: '0.5rem 0.75rem',
  position: 'fixed',
  right: '0.75rem',
  width: '22rem',
  zIndex: 5,
});

/** The panel's heading line: the selected node's name and kind, or the two ends of the selected link. */
export const panelTitle = style({ fontWeight: 600, margin: '0 0 0.25rem' });

/** A line of the panel's own actions. */
export const panelActions = style({ margin: '0.25rem 0' });

/** The panel's list of connections, one per line. */
export const panelList = style({ listStyle: 'none', margin: '0.25rem 0', padding: 0 });

/** One connection in the panel: the button that selects it, then the link to its page at the line's end. */
export const panelItem = style({ alignItems: 'baseline', display: 'flex', gap: '0.75rem', justifyContent: 'space-between', padding: '0.15rem 0' });

/** A button in the panel, drawn as text in the accent colour like the site's links, since it acts on the map rather than leaving the page. */
export const panelButton = style({
  background: 'none',
  border: 'none',
  color: vars.color.accent,
  cursor: 'pointer',
  font: 'inherit',
  padding: 0,
  selectors: { '&:hover, &:focus-visible': { textDecoration: 'underline' } },
  textAlign: 'left',
});

/* The panel's links take the accent colour too, so the panel reads as part of the site. */
globalStyle(`${panel} a`, { color: vars.color.accent });

/* Leave the whole map below its controls, including when it just fits a phone. */
const toolHeight = '2.75rem';
globalStyle(`${surface}[data-foldable]`, {
  boxSizing: 'border-box',
  height: `calc(100svh - ${barHeight} - ${toolHeight})`,
  top: `calc(${barHeight} + ${toolHeight})`,
});

export const foldTools = style({
  alignItems: 'center',
  background: vars.color.background,
  color: vars.color.muted,
  display: 'flex',
  fontSize: '0.875rem',
  gap: '0.5rem',
  height: toolHeight,
  left: navbarOffset,
  padding: '0 0.75rem',
  position: 'fixed',
  right: 0,
  top: barHeight,
  zIndex: 4,
  '@media': { '(max-width: 420px)': { fontSize: '0.8rem', gap: 0, padding: '0 0.25rem' } },
});

export const foldStatus = style({
  fontVariantNumeric: 'tabular-nums',
  '@media': { '(max-width: 34rem)': { clipPath: 'inset(50%)', position: 'absolute', whiteSpace: 'nowrap' } },
});
globalStyle(`${foldStatus} + button`, { marginLeft: 'auto' });
globalStyle(`${foldTools} button`, {
  background: 'none', border: 0, borderRadius: '0.375rem', color: vars.color.accent, cursor: 'pointer', font: 'inherit', minHeight: '2.5rem', padding: '0 0.375rem',
});
globalStyle(`${foldTools} button:disabled`, { color: vars.color.muted, cursor: 'default', opacity: 0.65 });
globalStyle(`${foldTools} button:enabled:hover, ${foldTools} button:focus-visible`, { background: vars.color.selection });

export const foldList = style({
  background: vars.color.background,
  border: `1px solid ${vars.color.muted}`,
  borderRadius: '0.5rem',
  color: vars.color.text,
  fontSize: '0.9375rem',
  inset: 'auto',
  left: `calc(${navbarOffset} + 0.5rem)`,
  listStyle: 'none',
  margin: 0,
  maxHeight: `calc(100svh - ${barHeight} - ${toolHeight} - 1rem)`,
  maxWidth: `calc(100% - ${navbarOffset} - 1rem)`,
  overflowY: 'auto',
  padding: '0.375rem',
  position: 'fixed',
  top: `calc(${barHeight} + ${toolHeight})`,
  width: '24rem',
});
globalStyle(`${foldList} li button`, {
  alignItems: 'baseline', color: vars.color.text, display: 'flex', gap: '0.875rem', minHeight: '2.75rem', overflowWrap: 'anywhere', padding: '0.5rem', textAlign: 'left', width: '100%',
});
globalStyle(`${foldList} strong`, { color: vars.color.accent, flex: 'none', fontVariantNumeric: 'tabular-nums', minWidth: '2rem', textAlign: 'right' });

export const foldButton = style({ cursor: 'pointer', outline: 'none' });
export const foldFrame = style({ fill: 'none', pointerEvents: 'none', stroke: vars.color.accent, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' });
export const foldBadge = style({ fill: vars.color.background, stroke: vars.color.accent, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' });
export const foldCount = style({ fill: vars.color.accent, fontSize: LABEL_SIZE, fontWeight: 600, pointerEvents: 'none', textRendering: 'geometricPrecision' });
globalStyle(`${foldButton}:hover ${foldBadge}, ${foldButton}:focus-visible ${foldBadge}`, { fill: vars.color.accent, strokeWidth: 2 });
globalStyle(`${foldButton}:hover ${foldCount}, ${foldButton}:focus-visible ${foldCount}`, { fill: vars.color.background });

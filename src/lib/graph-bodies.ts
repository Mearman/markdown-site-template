import type { NodeKind } from './graph-kinds';
import { GRID_PITCH } from './graph-route-grid';
import type { Point } from './routing';

/* Pure and free of Node and React imports, so the build, the drawing and the tests read one geometry. Basic arithmetic only, like the layout, so every processor draws the same bits. */

/** The outlines a node body can have, each a different silhouette. */
export type Outline = 'chamfered' | 'folded' | 'pill' | 'rounded' | 'slanted' | 'square' | 'tag';

/** How a body is filled: with a tint of its kind's colour, or left the page colour so only its border shows. */
export type Fill = 'outline' | 'tint';

/** How a body's border is drawn. */
export type Border = 'dashed' | 'thick' | 'thin';

/** What a body looks like before its label is read. */
export interface Body {
  readonly border: Border;
  readonly fill: Fill;
  readonly outline: Outline;
}

/**
 * Each kind's body, so a reader tells the kinds apart from the silhouette and fill alone, in greyscale and under any colour-vision deficiency: the site's own writing is tinted, a post a sheet with a folded corner, a page a plain sheet and a topic a pill; what it is filed under or points to is outlined only, a tag in a tag's shape, a repository with cut corners and a heavy border, an external page slanted; a page not written yet has a dashed outline. No two kinds share an outline. The record's type makes a new node kind without a body a type error.
 */
export const KIND_BODIES = {
  external: { border: 'thin', fill: 'outline', outline: 'slanted' },
  ghost: { border: 'dashed', fill: 'outline', outline: 'rounded' },
  page: { border: 'thin', fill: 'tint', outline: 'square' },
  post: { border: 'thin', fill: 'tint', outline: 'folded' },
  repo: { border: 'thick', fill: 'outline', outline: 'chamfered' },
  tag: { border: 'thin', fill: 'outline', outline: 'tag' },
  topic: { border: 'thin', fill: 'tint', outline: 'pill' },
} as const satisfies Record<NodeKind, Body>;

/** How far a body's distinguishing feature (a folded corner, a cut corner, a tag's point, a slant) reaches into its bounding box, in drawing units: room the label keeps clear on the left and right, and large enough to show at the site map's default fitted zoom. */
export const FEATURE = 14;

/* The radius of a not-written-yet body's rounded corners and of a topic's, in drawing units. A topic's is as round as an edge allows: an edge may end on a box's side one grid pitch from a corner heading diagonally inwards, and that line passes the corner's centre at (2r - pitch) / sqrt 2, which must not exceed r for the line to meet the curve, so r is at most pitch / (2 - sqrt 2). */
const CORNER = 8;
const PILL_RADIUS = Math.floor(GRID_PITCH / (2 - Math.SQRT2));

/* One step of a quarter circle drawn as eight sides: the cosine and sine of 11.25 degrees, written out so no step calls Math.cos or Math.sin, which are not correctly rounded. */
const STEP_COS = 0.9807852804032304;
const STEP_SIN = 0.19509032201612825;
const STEPS_PER_QUARTER = 8;
const QUARTERS = 4;

/* The unit directions round a circle, clockwise on screen from straight right, at each step. */
const ROUND: readonly Point[] = (() => {
  const directions: Point[] = [];
  let direction = { x: 1, y: 0 };
  for (let step = 0; step < STEPS_PER_QUARTER * QUARTERS; step += 1) {
    directions.push(direction);
    direction = { x: direction.x * STEP_COS - direction.y * STEP_SIN, y: direction.x * STEP_SIN + direction.y * STEP_COS };
  }

  return directions;
})();

/* Points of a curve to a thousandth of a drawing unit: an arc's end then lies exactly on the straight side it meets, so an edge running along that side meets the outline there, and the drawing's markup stays short. */
const PRECISION = 1000;
const rounded = (value: number): number => Math.round(value * PRECISION) / PRECISION;

/* A quarter of a circle about a centre, from the start of quarter `quarter` (0 straight right, then down, left and up) to the start of the next. */
function quarterArc(centre: Point, radius: number, quarter: number): readonly Point[] {
  return Array.from({ length: STEPS_PER_QUARTER + 1 }, (_, step) => {
    const direction = ROUND[(quarter * STEPS_PER_QUARTER + step) % ROUND.length] ?? { x: 1, y: 0 };

    return { x: rounded(centre.x + radius * direction.x), y: rounded(centre.y + radius * direction.y) };
  });
}

/* Removes consecutive duplicate vertices (and a trailing vertex equal to the first) so compact outlines never emit zero-length segments. */
function dedupeClosed(points: readonly Point[]): readonly Point[] {
  const result: Point[] = [];
  for (const point of points) {
    const previous = result.at(-1);
    if (previous?.x !== point.x || previous.y !== point.y) {
      result.push(point);
    }
  }
  const first = result[0];
  const last = result.at(-1);
  if (result.length > 1 && first?.x === last?.x && first?.y === last?.y) {
    result.pop();
  }

  return result;
}

/* The quarters of the corners of a rectangle in clockwise order from top left, and which side each corner's centre is set in from. */
const CORNER_QUARTERS = [
  { quarter: 2, sx: 1, sy: 1 },
  { quarter: 3, sx: -1, sy: 1 },
  { quarter: 0, sx: -1, sy: -1 },
  { quarter: 1, sx: 1, sy: -1 },
] as const;

/** A node body's bounding box: its centre and its size, in drawing units. */
export interface BodyBox {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

function roundedCorners(box: BodyBox, radius: number): readonly Point[] {
  const corners = [
    { x: box.x - box.width / 2, y: box.y - box.height / 2 },
    { x: box.x + box.width / 2, y: box.y - box.height / 2 },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    { x: box.x - box.width / 2, y: box.y + box.height / 2 },
  ];

  return dedupeClosed(
    CORNER_QUARTERS.flatMap(({ quarter, sx, sy }, index) => {
      const corner = corners[index] ?? { x: box.x, y: box.y };

      return quarterArc({ x: corner.x + sx * radius, y: corner.y + sy * radius }, radius, quarter);
    }),
  );
}

/**
 * The outline of a body as a closed polygon, clockwise on screen from its top left, inside its bounding box and touching all four of its sides.
 * @param outline - The outline.
 * @param box - The body's bounding box.
 * @returns The polygon's corners; the side from the last back to the first closes it.
 */
export function outlineOf(outline: Outline, box: BodyBox): readonly Point[] {
  const left = box.x - box.width / 2;
  const right = box.x + box.width / 2;
  const top = box.y - box.height / 2;
  const bottom = box.y + box.height / 2;
  const drawers: Readonly<Record<Outline, () => readonly Point[]>> = {
    chamfered: () =>
      dedupeClosed([
        { x: left + FEATURE, y: top },
        { x: right - FEATURE, y: top },
        { x: right, y: top + FEATURE },
        { x: right, y: bottom - FEATURE },
        { x: right - FEATURE, y: bottom },
        { x: left + FEATURE, y: bottom },
        { x: left, y: bottom - FEATURE },
        { x: left, y: top + FEATURE },
      ]),
    folded: () => [
      { x: left, y: top },
      { x: right - FEATURE, y: top },
      { x: right, y: top + FEATURE },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ],
    pill: () => roundedCorners(box, Math.min(PILL_RADIUS, box.height / 2)),
    rounded: () => roundedCorners(box, CORNER),
    slanted: () => [
      { x: left + FEATURE, y: top },
      { x: right, y: top },
      { x: right - FEATURE, y: bottom },
      { x: left, y: bottom },
    ],
    square: () => [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ],
    tag: () => [
      { x: left + FEATURE, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left + FEATURE, y: bottom },
      { x: left, y: box.y },
    ],
  };

  return drawers[outline]();
}

/**
 * The marks a body draws inside its outline: the crease of a folded corner. Every other outline draws none.
 * @param outline - The outline.
 * @param box - The body's bounding box.
 * @returns Polylines to stroke, possibly none.
 */
export function outlineDetail(outline: Outline, box: BodyBox): readonly (readonly Point[])[] {
  if (outline !== 'folded') {
    return [];
  }
  const right = box.x + box.width / 2;
  const top = box.y - box.height / 2;

  return [
    [
      { x: right - FEATURE, y: top },
      { x: right - FEATURE, y: top + FEATURE },
      { x: right, y: top + FEATURE },
    ],
  ];
}

/**
 * The SVG path data of a closed polygon or an open polyline.
 * @param points - The points.
 * @param closed - Whether the path returns to its first point.
 * @returns `M x y L x y ...`, ending `Z` when closed.
 */
export function polygonData(points: readonly Point[], closed: boolean): string {
  const data = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${String(point.x)} ${String(point.y)}`).join(' ');

  return closed ? `${data} Z` : data;
}

const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;

/* The least distance along a ray from `start` in direction `along` at which it meets the segment from `a` to `b`, or undefined when it never does; a ray running along the segment meets it at the nearer of the segment's ends ahead of it, or at once when it starts on it. */
function meet(start: Point, along: Point, a: Point, b: Point): number | undefined {
  const side = { x: b.x - a.x, y: b.y - a.y };
  const offset = { x: a.x - start.x, y: a.y - start.y };
  const turn = cross(along, side);
  const square = along.x * along.x + along.y * along.y;
  if (turn === 0) {
    if (cross(offset, along) !== 0) {
      return undefined;
    }
    const ta = (offset.x * along.x + offset.y * along.y) / square;
    const tb = ((b.x - start.x) * along.x + (b.y - start.y) * along.y) / square;
    if (ta <= 0 && tb >= 0) {
      return 0;
    }
    if (tb <= 0 && ta >= 0) {
      return 0;
    }
    const ahead = [ta, tb].filter((t) => t >= 0);

    return ahead.length === 0 ? undefined : Math.min(...ahead);
  }
  const t = cross(offset, side) / turn;
  const s = cross(offset, along) / turn;

  return t >= 0 && s >= 0 && s <= 1 ? t : undefined;
}

/**
 * Where an edge that the router ends on a body's bounding box meets the body itself: the edge's last segment carried on, in its own direction, to the first point of the outline. The router keeps every other edge out of the bounding box, so the part added lies in this body's box alone and the edge keeps its clearance from everything else.
 * @param end - The edge's end, on the bounding box.
 * @param before - The point before the end along the edge.
 * @param outline - The body's outline, from `outlineOf`.
 * @returns The point on the outline, to a thousandth of a drawing unit; `end` itself when it is already on it.
 * @throws Error - when the carried-on segment never meets the outline, which an end on the bounding box heading inwards always does.
 */
export function endOnOutline(end: Point, before: Point, outline: readonly Point[]): Point {
  const along = { x: end.x - before.x, y: end.y - before.y };
  const hits = outline.flatMap((a, index) => {
    const hit = meet(end, along, a, outline[(index + 1) % outline.length] ?? a);

    return hit === undefined ? [] : [hit];
  });
  if (hits.length === 0) {
    throw new Error(`an edge ending at ${String(end.x)}, ${String(end.y)} from ${String(before.x)}, ${String(before.y)} never meets the outline of its body, ${polygonData(outline, true)}`);
  }
  const t = Math.min(...hits);

  /* Rounded as the outline's curves are: an end on a grid vertex moved equally on both axes stays exactly diagonal. */
  return { x: rounded(end.x + t * along.x), y: rounded(end.y + t * along.y) };
}

import { TOUCH, grow as growRect, segmentHitsRect, segmentsCross } from './routing';
import type { Point, Rect } from './routing';

/* The geometry an octilinear edge drawing must satisfy, and the checker that proves a drawing does. Pure functions of their inputs, shared by the router (which refuses to emit a drawing the checker rejects), the unit tests and the built-output test. */

/* Decimal places of a distance quoted in a violation. */
const DETAIL_DIGITS = 3;

/** The least distance an edge keeps from the box of every node it does not end at. */
export const NODE_CLEARANCE = 10;

/** The least distance between two edges anywhere they do not cross: parallel tracks in one channel, a track passing a bend, or two ports on one side of a box. */
export const TRACK_CLEARANCE = 9;

/** The least length of a segment between two bends, so two 45 degree bends never sit close enough to read as one sharper turn: the grid pitch the site's router draws on, the shortest segment it can draw. */
export const MIN_BEND_SPACING = 14;

/** The largest turn an edge may make at a bend, in degrees: one octant. A sharper turn is two bends of this with a segment of at least `MIN_BEND_SPACING` between them. */
export const MAX_BEND_DEGREES = 45;

/** A node to route between: the centre of its box and the box's size. */
export interface RouteNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A subgraph container in a drawing: its bounding box, its header label box in the top-left corner, optional merged node, and direct children. */
export interface RouteSubgraph {
  readonly id: string;
  readonly node?: string;
  readonly parent?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly headerWidth: number;
  readonly headerHeight: number;
  readonly nodes: readonly string[];
  readonly subgraphs: readonly string[];
}

/** An edge to route, between two distinct nodes. */
export interface RouteEdge {
  readonly from: string;
  readonly to: string;
}

/** A routed edge: a polyline that starts on the boundary of the `from` node's box and ends on the boundary of the `to` node's box. */
export interface RoutedEdge extends RouteEdge {
  readonly points: readonly Point[];
}

/** What a violation breaks. */
export type ViolationRule = 'bend' | 'clearance' | 'degenerate' | 'duplicate' | 'endpoint' | 'grid' | 'header' | 'node' | 'octilinear' | 'own-node' | 'port' | 'run' | 'subgraph' | 'unknown-node';

/** One broken invariant, naming the edge and what it breaks. */
export interface Violation {
  readonly edge: string;
  readonly rule: ViolationRule;
  readonly detail: string;
}

/** What a subgraph violation breaks. */
export type SubgraphViolationRule = 'children' | 'containment' | 'header' | 'overlap' | 'parent' | 'unknown';

/** One broken subgraph invariant, naming the subgraph and what it breaks. */
export interface SubgraphViolation {
  readonly subgraph: string;
  readonly rule: SubgraphViolationRule;
  readonly detail: string;
}

/**
 * The key an edge is reported and stored under.
 * @param edge - The edge.
 * @returns `from>to`.
 */
export function edgeKey(edge: RouteEdge): string {
  return `${edge.from}>${edge.to}`;
}

/**
 * The key two edges between the same pair of nodes share, whichever way they point.
 * @param edge - The edge.
 * @returns The two ids, sorted, joined by `|`.
 */
export function pairKey(edge: RouteEdge): string {
  return edge.from < edge.to ? `${edge.from}|${edge.to}` : `${edge.to}|${edge.from}`;
}

/**
 * A node or subgraph's box.
 * @param node - The placed box.
 * @param grow - How far to grow the box on every side.
 * @returns The box as a rectangle.
 */
export function boxOf(node: Pick<RouteNode, 'height' | 'width' | 'x' | 'y'>, grow = 0): Rect {
  const halfWidth = node.width / 2;
  const halfHeight = node.height / 2;

  return { bottom: node.y + halfHeight + grow, left: node.x - halfWidth - grow, right: node.x + halfWidth + grow, top: node.y - halfHeight - grow };
}

/**
 * The bounding rectangle of a subgraph's top-left header label.
 * @param subgraph - The placed subgraph.
 * @returns The header rectangle.
 */
export function headerBoxOf(subgraph: RouteSubgraph): Rect {
  const left = subgraph.x - subgraph.width / 2;
  const top = subgraph.y - subgraph.height / 2;

  return { bottom: top + subgraph.headerHeight, left, right: left + subgraph.headerWidth, top };
}

/**
 * Whether a segment is horizontal, vertical or at exactly 45 degrees. Exact comparison on purpose: the router places every bend on an integer grid, so a true octilinear segment compares equal.
 * @param a - One end.
 * @param b - The other end.
 * @returns True for an octilinear segment of non-zero length.
 */
export function isOctilinear(a: Point, b: Point): boolean {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);

  return (dx > TOUCH || dy > TOUCH) && (dx < TOUCH || dy < TOUCH || Math.abs(dx - dy) < TOUCH);
}

function onGrid(value: number, pitch: number): boolean {
  return Math.abs(value - Math.round(value / pitch) * pitch) < TOUCH;
}

/**
 * Whether a segment is octilinear and runs along a line of the shared `pitch`-unit 4-family grid (horizontal `y`, vertical `x`, falling `(x - y) / sqrt 2` or rising `(x + y) / sqrt 2` is a multiple of `pitch`).
 * @param a - One end.
 * @param b - The other end.
 * @param pitch - The grid spacing.
 * @param origin - The grid origin.
 * @returns True when the segment follows the shared octilinear grid.
 */
export function isOnOctilinearGrid(a: Point, b: Point, pitch: number, origin: Point = { x: 0, y: 0 }): boolean {
  if (!isOctilinear(a, b)) {
    return false;
  }
  const ax = a.x - origin.x;
  const ay = a.y - origin.y;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) < TOUCH) {
    return onGrid(ay, pitch);
  }
  if (Math.abs(dx) < TOUCH) {
    return onGrid(ax, pitch);
  }

  return dx * dy > 0 ? onGrid((ax - ay) / Math.SQRT2, pitch) : onGrid((ax + ay) / Math.SQRT2, pitch);
}

function orientation(o: Point, a: Point, b: Point): number {
  const value = (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  return Math.abs(value) < TOUCH ? 0 : Math.sign(value);
}

function within(o: Point, a: Point, b: Point): boolean {
  return Math.min(a.x, b.x) - TOUCH <= o.x && o.x <= Math.max(a.x, b.x) + TOUCH && Math.min(a.y, b.y) - TOUCH <= o.y && o.y <= Math.max(a.y, b.y) + TOUCH;
}

/**
 * Whether two closed segments share any point: a crossing, a touch, a shared end or a collinear overlap.
 * @param a - Start of the first segment.
 * @param b - End of the first segment.
 * @param c - Start of the second segment.
 * @param d - End of the second segment.
 * @returns True when the segments meet.
 */
export function segmentsMeet(a: Point, b: Point, c: Point, d: Point): boolean {
  /* Segments whose bounding boxes are apart by more than `TOUCH` share no point; ruling them out first skips the four orientations for most pairs. */
  if (Math.max(a.x, b.x) + TOUCH < Math.min(c.x, d.x) || Math.max(c.x, d.x) + TOUCH < Math.min(a.x, b.x) || Math.max(a.y, b.y) + TOUCH < Math.min(c.y, d.y) || Math.max(c.y, d.y) + TOUCH < Math.min(a.y, b.y)) {
    return false;
  }
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 !== o2 && o3 !== o4) {
    return true;
  }

  return (o1 === 0 && within(c, a, b)) || (o2 === 0 && within(d, a, b)) || (o3 === 0 && within(a, c, d)) || (o4 === 0 && within(b, c, d));
}

function pointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));

  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * The least distance between two closed segments.
 * @param a - Start of the first segment.
 * @param b - End of the first segment.
 * @param c - Start of the second segment.
 * @param d - End of the second segment.
 * @returns Zero when they meet, else the distance between their nearest points.
 */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsMeet(a, b, c, d)) {
    return 0;
  }

  return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

/**
 * A polyline with every point that continues straight on in the same direction removed, so a run along one line is one segment.
 * @param points - The polyline.
 * @returns The same path with only its ends and bends.
 */
export function simplify(points: readonly Point[]): readonly Point[] {
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept.at(-1);
    const before = kept[kept.length - 2];
    if (last !== undefined && Math.hypot(point.x - last.x, point.y - last.y) < TOUCH) {
      continue;
    }
    if (last !== undefined && before !== undefined && orientation(before, last, point) === 0 && (last.x - before.x) * (point.x - last.x) + (last.y - before.y) * (point.y - last.y) > 0) {
      kept[kept.length - 1] = point;
      continue;
    }
    kept.push(point);
  }

  return kept;
}

/* The turns a bend can make, in degrees, each with the cosine of the angle between the segments before and after it. */
const TURNS = [
  { cosine: 1, degrees: 0 },
  { cosine: Math.SQRT1_2, degrees: 45 },
  { cosine: 0, degrees: 90 },
  { cosine: -Math.SQRT1_2, degrees: 135 },
  { cosine: -1, degrees: 180 },
] as const;

/* The cosine of the angle between two vectors of non-zero length. */
function cosineBetween(u: Point, v: Point): number {
  return (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
}

/**
 * How far an edge turns at each of its bends, from the points of the drawn polyline alone: the angle between the segment into each bend and the one out of it, to the nearest multiple of 45 degrees, which is exact for an octilinear polyline.
 * @param points - The polyline.
 * @returns One turn per bend, in degrees, in order along the polyline; empty for a straight edge.
 */
export function bendDegrees(points: readonly Point[]): readonly number[] {
  const simple = simplify(points);

  return simple.slice(1, -1).map((bend, index) => {
    const before = simple[index] ?? bend;
    const after = simple[index + 2] ?? bend;
    const cosine = cosineBetween({ x: bend.x - before.x, y: bend.y - before.y }, { x: after.x - bend.x, y: after.y - bend.y });

    return TURNS.reduce((nearest, turn) => (Math.abs(turn.cosine - cosine) < Math.abs(nearest.cosine - cosine) ? turn : nearest)).degrees;
  });
}

/* The outward normals of the sides of a box a point lies on: one on a side, two at a corner. */
function outwardNormals(point: Point, rect: Rect): readonly Point[] {
  return [
    { at: rect.left, normal: { x: -1, y: 0 }, value: point.x },
    { at: rect.right, normal: { x: 1, y: 0 }, value: point.x },
    { at: rect.top, normal: { x: 0, y: -1 }, value: point.y },
    { at: rect.bottom, normal: { x: 0, y: 1 }, value: point.y },
  ].flatMap((side) => (Math.abs(side.value - side.at) < TOUCH ? [side.normal] : []));
}

/* Whether a segment leaving a box at `port` towards `next` points straight out perpendicular to the one side the port is on (or, for an inward connection from a merged subgraph-node to its descendant, straight into it): a slanted segment leaves at an angle, and a port at a corner, on two sides, lets an edge run along a side or meet the box at a point, so neither is allowed. */
function leavesSquarely(port: Point, next: Point, rect: Rect, inward = false): boolean {
  const out = { x: next.x - port.x, y: next.y - port.y };
  const [normal, ...others] = outwardNormals(port, rect);
  if (normal === undefined || others.length !== 0) {
    return false;
  }

  return inward ? cosineBetween(out, normal) < -(1 - TOUCH) : cosineBetween(out, normal) > 1 - TOUCH;
}

/**
 * The segments of a polyline, each as its two ends.
 * @param points - The polyline.
 * @returns Consecutive pairs of points.
 */
export function segmentsOf(points: readonly Point[]): readonly (readonly [Point, Point])[] {
  return points.slice(1).map((point, index) => [points[index] ?? point, point] as const);
}

/**
 * The length of a polyline.
 * @param points - The polyline.
 * @returns The sum of its segment lengths.
 */
export function polylineLength(points: readonly Point[]): number {
  return segmentsOf(points).reduce((total, [a, b]) => total + Math.hypot(b.x - a.x, b.y - a.y), 0);
}

/**
 * The octilinear distance between two points: the length of the shortest path made of horizontal, vertical and 45 degree segments with nothing in the way.
 * @param a - One point.
 * @param b - The other.
 * @returns `max(dx, dy) + (sqrt 2 - 1) * min(dx, dy)`.
 */
export function octileDistance(a: Point, b: Point): number {
  return octileLength(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/**
 * The octilinear distance across given horizontal and vertical spans, as `octileDistance` measures it.
 * @param dx - The horizontal span, not negative.
 * @param dy - The vertical span, not negative.
 * @returns `max(dx, dy) + (sqrt 2 - 1) * min(dx, dy)`.
 */
export function octileLength(dx: number, dy: number): number {
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

/**
 * How many times different polylines meet. Two polylines that meet only at an end they share (straight lines drawn from the centre of a common node) do not count, so the same count serves for a straight-line drawing and for a routed one.
 * @param polylines - The polylines.
 * @returns The number of meeting segment pairs across different polylines.
 */
export function countCrossings(polylines: readonly (readonly Point[])[]): number {
  const simple = polylines.map((points) => simplify(points));
  let crossings = 0;
  for (let i = 0; i < simple.length; i += 1) {
    for (let j = i + 1; j < simple.length; j += 1) {
      crossings += polylineMeetings(simple[i] ?? [], simple[j] ?? []);
    }
  }

  return crossings;
}

function sharedEnds(one: readonly Point[], two: readonly Point[]): readonly Point[] {
  const ends = [one[0], one.at(-1)].filter((point) => point !== undefined);

  return ends.filter((end) => [two[0], two.at(-1)].some((other) => other !== undefined && Math.hypot(other.x - end.x, other.y - end.y) < TOUCH));
}

function polylineMeetings(one: readonly Point[], two: readonly Point[]): number {
  const shared = sharedEnds(one, two);
  /* A crossing at a bend of one polyline meets two of its segments at the same point, so meetings are counted once per distinct point; an overlap along a line counts once per overlapping pair. */
  const points: Point[] = [];
  let overlaps = 0;
  for (const [a, b] of segmentsOf(one)) {
    for (const [c, d] of segmentsOf(two)) {
      if (!segmentsMeet(a, b, c, d)) {
        continue;
      }
      const at = singleMeeting(a, b, c, d);
      if (at === undefined) {
        overlaps += 1;
      } else if (!shared.some((end) => Math.hypot(end.x - at.x, end.y - at.y) < TOUCH) && !points.some((point) => Math.hypot(point.x - at.x, point.y - at.y) < TOUCH)) {
        points.push(at);
      }
    }
  }

  return points.length + overlaps;
}

/* The one point two meeting segments share, or undefined when they overlap along a line and so share many. */
function singleMeeting(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const denominator = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(denominator) < TOUCH) {
    const ends = [a, b, c, d].filter((point, index) => (index < 2 ? within(point, c, d) && orientation(c, d, point) === 0 : within(point, a, b) && orientation(a, b, point) === 0));
    const first = ends[0];

    return first !== undefined && ends.every((point) => Math.hypot(point.x - first.x, point.y - first.y) < TOUCH) ? first : undefined;
  }
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / denominator;

  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

function onBoundary(point: Point, rect: Rect): boolean {
  const inside = point.x >= rect.left - TOUCH && point.x <= rect.right + TOUCH && point.y >= rect.top - TOUCH && point.y <= rect.bottom + TOUCH;
  const edge = Math.abs(point.x - rect.left) < TOUCH || Math.abs(point.x - rect.right) < TOUCH || Math.abs(point.y - rect.top) < TOUCH || Math.abs(point.y - rect.bottom) < TOUCH;

  return inside && edge;
}

/**
 * Identify the groups an edge at a given node can enter.
 * @param subgraphs - The placed hierarchy.
 * @returns The groups above each node and any group the node represents.
 */
export function ancestorSubgraphsByNode(subgraphs: readonly RouteSubgraph[]): {
  readonly ancestorsByNode: ReadonlyMap<string, ReadonlySet<string>>;
  readonly mergedSubgraphOfNode: ReadonlyMap<string, string>;
} {
  const byId = new Map(subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
  const chainOf = (subgraphId: string): ReadonlySet<string> => {
    const chain = new Set<string>();
    let current: string | undefined = subgraphId;
    while (current !== undefined && !chain.has(current)) {
      chain.add(current);
      current = byId.get(current)?.parent;
    }

    return chain;
  };
  const ancestorsByNode = new Map<string, ReadonlySet<string>>();
  const mergedSubgraphOfNode = new Map<string, string>();
  for (const subgraph of subgraphs) {
    const chain = chainOf(subgraph.id);
    for (const nodeId of subgraph.nodes) {
      ancestorsByNode.set(nodeId, chain);
    }
    if (subgraph.node !== undefined) {
      mergedSubgraphOfNode.set(subgraph.node, subgraph.id);
      ancestorsByNode.set(subgraph.node, subgraph.parent === undefined ? new Set<string>() : chainOf(subgraph.parent));
    }
  }

  return { ancestorsByNode, mergedSubgraphOfNode };
}

interface SubgraphCheckContext {
  readonly ancestorsByNode: ReadonlyMap<string, ReadonlySet<string>>;
  readonly headers: readonly { readonly box: Rect; readonly id: string }[];
  readonly mergedSubgraphOfNode: ReadonlyMap<string, string>;
  readonly subgraphBoxes: readonly { readonly box: Rect; readonly id: string; readonly node?: string }[];
}

function checkOne(route: RoutedEdge, byId: ReadonlyMap<string, RouteNode>, context: SubgraphCheckContext): readonly Violation[] {
  const { ancestorsByNode, headers, mergedSubgraphOfNode, subgraphBoxes } = context;
  const key = edgeKey(route);
  const from = byId.get(route.from);
  const to = byId.get(route.to);
  if (from === undefined || to === undefined) {
    return [{ detail: 'names a node that is not in the drawing', edge: key, rule: 'unknown-node' }];
  }
  const found: Violation[] = [];
  const first = route.points[0];
  const last = route.points.at(-1);
  if (route.points.length < 2 || first === undefined || last === undefined) {
    return [{ detail: 'has fewer than two points', edge: key, rule: 'degenerate' }];
  }
  const allowed = new Set<string>([...(ancestorsByNode.get(route.from) ?? []), ...(ancestorsByNode.get(route.to) ?? [])]);
  const mergedFrom = mergedSubgraphOfNode.get(route.from);
  const mergedTo = mergedSubgraphOfNode.get(route.to);
  const fromInward = mergedFrom !== undefined && allowed.has(mergedFrom);
  const toInward = mergedTo !== undefined && allowed.has(mergedTo);

  if (!onBoundary(first, boxOf(from))) {
    found.push({ detail: `starts at (${String(first.x)}, ${String(first.y)}), off the boundary of ${route.from}`, edge: key, rule: 'endpoint' });
  }
  if (!onBoundary(last, boxOf(to))) {
    found.push({ detail: `ends at (${String(last.x)}, ${String(last.y)}), off the boundary of ${route.to}`, edge: key, rule: 'endpoint' });
  }
  found.push(...checkShape(route, { from: boxOf(from), fromInward, to: boxOf(to), toInward }));
  for (const [a, b] of segmentsOf(route.points)) {
    const where = (): string => `(${String(a.x)}, ${String(a.y)}) to (${String(b.x)}, ${String(b.y)})`;
    if (Math.abs(a.x - b.x) < TOUCH && Math.abs(a.y - b.y) < TOUCH) {
      found.push({ detail: `has a zero-length segment at ${where()}`, edge: key, rule: 'degenerate' });
      continue;
    }
    if (!isOctilinear(a, b)) {
      found.push({ detail: `segment ${where()} is not horizontal, vertical or at 45 degrees`, edge: key, rule: 'octilinear' });
    }
    const left = Math.min(a.x, b.x) - NODE_CLEARANCE;
    const right = Math.max(a.x, b.x) + NODE_CLEARANCE;
    const top = Math.min(a.y, b.y) - NODE_CLEARANCE;
    const bottom = Math.max(a.y, b.y) + NODE_CLEARANCE;
    for (const node of byId.values()) {
      if (node.x + node.width / 2 < left || node.x - node.width / 2 > right || node.y + node.height / 2 < top || node.y - node.height / 2 > bottom) {
        continue;
      }
      const own = node.id === route.from || node.id === route.to;
      const mergedId = mergedSubgraphOfNode.get(node.id);
      if (mergedId !== undefined && allowed.has(mergedId)) {
        continue;
      }
      if (segmentHitsRect(a, b, boxOf(node, own ? 0 : NODE_CLEARANCE))) {
        found.push(own ? { detail: `segment ${where()} enters its own end ${node.id}`, edge: key, rule: 'own-node' } : { detail: `segment ${where()} comes within the clearance of ${node.id}`, edge: key, rule: 'node' });
      }
    }
    /* Most runs are far from every group. Test the bounds before clipping
       a segment to the header or looking up the edge's ancestor groups. */
    const near = (box: Rect): boolean => box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom;
    for (const header of headers) {
      if (near(header.box) && segmentHitsRect(a, b, header.box)) {
        found.push({ detail: `segment ${where()} comes within the clearance of header ${header.id}`, edge: key, rule: 'header' });
      }
    }
    for (const subgraph of subgraphBoxes) {
      if (!near(subgraph.box) || allowed.has(subgraph.id) || subgraph.node === route.from || subgraph.node === route.to) {
        continue;
      }
      if (segmentHitsRect(a, b, subgraph.box)) {
        found.push({ detail: `segment ${where()} enters or comes within the clearance of subgraph ${subgraph.id}`, edge: key, rule: 'subgraph' });
      }
    }
  }

  return found;
}

/* The turns of one edge: every bend at most `MAX_BEND_DEGREES`, every segment between two bends at least `MIN_BEND_SPACING` long, and the first and last segments strictly perpendicular out of the one box side their port is on, never slanted, along it or at a corner. */
function checkShape(route: RoutedEdge, ends: { readonly from: Rect; readonly fromInward?: boolean; readonly to: Rect; readonly toInward?: boolean }): readonly Violation[] {
  const key = edgeKey(route);
  const simple = simplify(route.points);
  const found: Violation[] = [];
  bendDegrees(simple).forEach((degrees, index) => {
    const at = simple[index + 1];
    if (degrees > MAX_BEND_DEGREES && at !== undefined) {
      found.push({ detail: `bends through ${String(degrees)} degrees at (${String(at.x)}, ${String(at.y)}), more than ${String(MAX_BEND_DEGREES)}`, edge: key, rule: 'bend' });
    }
  });
  segmentsOf(simple).slice(1, -1).forEach(([a, b]) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < MIN_BEND_SPACING - TOUCH) {
      found.push({ detail: `runs only ${length.toFixed(DETAIL_DIGITS)} between the bends at (${String(a.x)}, ${String(a.y)}) and (${String(b.x)}, ${String(b.y)}), under the bend spacing`, edge: key, rule: 'run' });
    }
  });
  const [first, second] = simple;
  const [last, penultimate] = [...simple].reverse();
  if (first !== undefined && second !== undefined && !leavesSquarely(first, second, ends.from, ends.fromInward === true)) {
    found.push({ detail: `leaves ${route.from} at (${String(first.x)}, ${String(first.y)}) not perpendicular to a side or from a corner`, edge: key, rule: 'port' });
  }
  if (last !== undefined && penultimate !== undefined && !leavesSquarely(last, penultimate, ends.to, ends.toInward === true)) {
    found.push({ detail: `enters ${route.to} at (${String(last.x)}, ${String(last.y)}) not perpendicular to a side or at a corner`, edge: key, rule: 'port' });
  }

  return found;
}

/**
 * Sweep the segment bounds left to right. The precise distance and intersection
 * tests only need pairs whose projections overlap on all four axes within the margin.
 * @param segments - The runs to compare, with any data the caller needs.
 * @param margin - How far apart two projections can be.
 * @param visit - Called once per candidate, in original input order within the pair.
 */
export function visitNearbySegments<T extends { readonly a: Point; readonly b: Point }>(segments: readonly T[], margin: number, visit: (one: T, two: T) => void): void {
  /* Diagonal runs in a bundle share almost their entire bounding box.
     Project onto x+y and x-y too, scaling the margin by the axis length. */
  const diagonal = (margin + TOUCH) * Math.SQRT2;
  const sorted = segments.map((item, index) => {
    const { a, b } = item;

    return {
      bottom: Math.max(a.y, b.y), index, item, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y),
      maxSum: Math.max(a.x + a.y, b.x + b.y), minSum: Math.min(a.x + a.y, b.x + b.y),
      maxDiff: Math.max(a.x - a.y, b.x - b.y), minDiff: Math.min(a.x - a.y, b.x - b.y),
    };
  }).sort((a, b) => a.left - b.left);
  for (const [at, one] of sorted.entries()) {
    for (let i = at + 1; i < sorted.length; i += 1) {
      const two = sorted[i];
      if (!two || two.left > one.right + margin) {
        break;
      }
      if (one.top <= two.bottom + margin && two.top <= one.bottom + margin
        && one.minSum <= two.maxSum + diagonal && two.minSum <= one.maxSum + diagonal
        && one.minDiff <= two.maxDiff + diagonal && two.minDiff <= one.maxDiff + diagonal) {
        if (one.index < two.index) {
          visit(one.item, two.item);
        } else {
          visit(two.item, one.item);
        }
      }
    }
  }
}

/* Every place two different routes come closer than the track clearance without crossing cleanly. */
function checkPairs(routes: readonly RoutedEdge[]): readonly Violation[] {
  const found: Violation[] = [];
  const runs = routes.flatMap((edge) => segmentsOf(simplify(edge.points)).map(([a, b]) => ({ a, b, edge })));
  visitNearbySegments(runs, TRACK_CLEARANCE, (one, two) => {
    if (one.edge === two.edge || segmentsCross(one.a, one.b, two.a, two.b)) {
      return;
    }
    const gap = segmentDistance(one.a, one.b, two.a, two.b);
    if (gap < TRACK_CLEARANCE - TOUCH) {
      found.push({ detail: `comes ${gap.toFixed(DETAIL_DIGITS)} from ${edgeKey(two.edge)} without crossing it, under the track clearance`, edge: edgeKey(one.edge), rule: 'clearance' });
    }
  });

  return found;
}

/**
 * Checks a routed drawing against every invariant: each edge runs from the boundary of its first node's box to the boundary of its second's, leaving and entering each perpendicular to (or strictly into, for merged subgraph-nodes) the side its port is on, every segment is octilinear and of non-zero length, every bend turns through at most `MAX_BEND_DEGREES` and bends are at least `MIN_BEND_SPACING` apart, no segment enters the box of a node it ends at or comes within the node clearance of any other node, any subgraph header or any subgraph enclosing neither endpoint, no two edges join the same pair of nodes, and two edges either cross cleanly (at one point inside both segments) or keep the track clearance between them.
 * @param nodes - Every node of the drawing.
 * @param routes - Every routed edge.
 * @param subgraphs - Placed subgraphs whose headers and boxes every unrelated route must clear.
 * @returns Every violation found; empty when the drawing is valid.
 */
export function checkRoutes(nodes: readonly RouteNode[], routes: readonly RoutedEdge[], subgraphs: readonly RouteSubgraph[] = []): readonly Violation[] {
  const byId = new Map(nodes.map((node) => [node.id, node] as const));
  const headers = subgraphs.map((subgraph) => ({ box: growRect(headerBoxOf(subgraph), NODE_CLEARANCE), id: subgraph.id }));
  const subgraphBoxes = subgraphs.map((subgraph) => ({ box: boxOf(subgraph, NODE_CLEARANCE), id: subgraph.id, ...(subgraph.node === undefined ? {} : { node: subgraph.node }) }));
  const { ancestorsByNode, mergedSubgraphOfNode } = ancestorSubgraphsByNode(subgraphs);
  const context: SubgraphCheckContext = { ancestorsByNode, headers, mergedSubgraphOfNode, subgraphBoxes };
  const seen = new Set<string>();
  const duplicates = routes.flatMap((route): Violation[] => {
    const pair = pairKey(route);
    if (seen.has(pair)) {
      return [{ detail: 'joins a pair of nodes another edge already joins', edge: edgeKey(route), rule: 'duplicate' }];
    }
    seen.add(pair);

    return [];
  });

  return [...duplicates, ...routes.flatMap((route) => checkOne(route, byId, context)), ...checkPairs(routes)];
}

/** True when the interiors of the two boxes overlap. */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right - TOUCH && b.left < a.right - TOUCH && a.top < b.bottom - TOUCH && b.top < a.bottom - TOUCH;
}

function strictlyInside(inner: Rect, outer: Rect, headerHeight: number): boolean {
  return inner.left > outer.left + TOUCH && inner.right < outer.right - TOUCH && inner.top > outer.top + headerHeight + TOUCH && inner.bottom < outer.bottom - TOUCH;
}

function validateHierarchy(
  subgraphs: readonly RouteSubgraph[],
  nodeById: ReadonlyMap<string, RouteNode>,
  subgraphById: ReadonlyMap<string, RouteSubgraph>,
): readonly SubgraphViolation[] {
  const found: SubgraphViolation[] = [];
  const claimedNodes = new Map<string, string>();
  const seenIds = new Set<string>();
  for (const subgraph of subgraphs) {
    if (seenIds.has(subgraph.id)) {
      found.push({ detail: 'repeats an earlier subgraph id', rule: 'parent', subgraph: subgraph.id });
    }
    seenIds.add(subgraph.id);
    if (subgraph.subgraphs.length === 0 && subgraph.nodes.length < (subgraph.node === undefined ? 2 : 1)) {
      found.push({ detail: 'has too few direct children', rule: 'children', subgraph: subgraph.id });
    }
    if (subgraph.headerWidth <= 0 || subgraph.headerHeight <= 0 || subgraph.headerWidth > subgraph.width || subgraph.headerHeight > subgraph.height) {
      found.push({ detail: 'header does not fit inside the subgraph box', rule: 'header', subgraph: subgraph.id });
    }
    if (subgraph.parent !== undefined) {
      const parent = subgraphById.get(subgraph.parent);
      if (parent === undefined) {
        found.push({ detail: `names unknown parent ${subgraph.parent}`, rule: 'unknown', subgraph: subgraph.id });
      } else if (!parent.subgraphs.includes(subgraph.id)) {
        found.push({ detail: `names parent ${subgraph.parent}, which does not list it`, rule: 'parent', subgraph: subgraph.id });
      }
    }
    for (const childId of subgraph.subgraphs) {
      const child = subgraphById.get(childId);
      if (child === undefined) {
        found.push({ detail: `lists unknown child subgraph ${childId}`, rule: 'unknown', subgraph: subgraph.id });
      } else if (child.parent !== subgraph.id) {
        found.push({ detail: `lists child subgraph ${childId}, whose parent is ${String(child.parent)}`, rule: 'parent', subgraph: subgraph.id });
      }
    }
    if (subgraph.node !== undefined) {
      const mergedNode = nodeById.get(subgraph.node);
      if (mergedNode === undefined) {
        found.push({ detail: `lists unknown merged node ${subgraph.node}`, rule: 'unknown', subgraph: subgraph.id });
      } else {
        const earlier = claimedNodes.get(subgraph.node);
        if (earlier !== undefined) {
          found.push({ detail: `claims merged node ${subgraph.node}, already claimed by ${earlier}`, rule: 'parent', subgraph: subgraph.id });
        } else {
          claimedNodes.set(subgraph.node, subgraph.id);
        }
        if (Math.abs(mergedNode.x - subgraph.x) > TOUCH || Math.abs(mergedNode.y - subgraph.y) > TOUCH || Math.abs(mergedNode.width - subgraph.width) > TOUCH || Math.abs(mergedNode.height - subgraph.height) > TOUCH) {
          found.push({ detail: `merged node ${subgraph.node} box does not match ${subgraph.id}`, rule: 'containment', subgraph: subgraph.id });
        }
      }
    }
    for (const nodeId of subgraph.nodes) {
      if (!nodeById.has(nodeId)) {
        found.push({ detail: `lists unknown child node ${nodeId}`, rule: 'unknown', subgraph: subgraph.id });
        continue;
      }
      const earlier = claimedNodes.get(nodeId);
      if (earlier !== undefined) {
        found.push({ detail: `claims node ${nodeId}, already claimed by ${earlier}`, rule: 'parent', subgraph: subgraph.id });
      } else {
        claimedNodes.set(nodeId, subgraph.id);
      }
    }
  }

  return found;
}

/**
 * Checks placed subgraphs against every structural and geometric invariant: valid child count, consistent parent/child references, valid header and merged-node dimensions, strict containment of direct children below the header, and strict disjointness between every subgraph and all non-descendant nodes (other than merged ancestors) and non-ancestor/non-descendant subgraphs.
 * @param nodes - Every node of the drawing.
 * @param subgraphs - Every placed subgraph.
 * @returns Every violation found; empty when valid.
 */
export function checkSubgraphs(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[]): readonly SubgraphViolation[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node] as const));
  const subgraphById = new Map(subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
  const found: SubgraphViolation[] = [...validateHierarchy(subgraphs, nodeById, subgraphById)];
  const ancestors = new Map<string, ReadonlySet<string>>();
  const mergedSubgraphOfNode = new Map<string, string>();
  for (const subgraph of subgraphs) {
    if (subgraph.node !== undefined) {
      mergedSubgraphOfNode.set(subgraph.node, subgraph.id);
    }
    const chain = new Set<string>();
    let current = subgraph.parent;
    while (current !== undefined) {
      if (current === subgraph.id || chain.has(current)) {
        found.push({ detail: 'forms a cycle in subgraph parent links', rule: 'parent', subgraph: subgraph.id });
        break;
      }
      chain.add(current);
      current = subgraphById.get(current)?.parent;
    }
    ancestors.set(subgraph.id, chain);
  }
  const descendants = new Map<string, Set<string>>(subgraphs.map((subgraph) => [subgraph.id, new Set<string>()]));
  for (const subgraph of subgraphs) {
    const owned = subgraph.node === undefined ? subgraph.nodes : [subgraph.node, ...subgraph.nodes];
    for (const nodeId of owned) {
      descendants.get(subgraph.id)?.add(nodeId);
      for (const ancestorId of ancestors.get(subgraph.id) ?? []) {
        descendants.get(ancestorId)?.add(nodeId);
      }
    }
  }
  for (const subgraph of subgraphs) {
    const outer = boxOf(subgraph);
    for (const nodeId of subgraph.nodes) {
      const node = nodeById.get(nodeId);
      if (node !== undefined && !strictlyInside(boxOf(node), outer, subgraph.headerHeight)) {
        found.push({ detail: `child node ${nodeId} is not strictly inside ${subgraph.id} below its header`, rule: 'containment', subgraph: subgraph.id });
      }
    }
    for (const childId of subgraph.subgraphs) {
      const child = subgraphById.get(childId);
      if (child !== undefined && !strictlyInside(boxOf(child), outer, subgraph.headerHeight)) {
        found.push({ detail: `child subgraph ${childId} is not strictly inside ${subgraph.id} below its header`, rule: 'containment', subgraph: subgraph.id });
      }
    }
    const inside = descendants.get(subgraph.id) ?? new Set<string>();
    const ownAncestors = ancestors.get(subgraph.id) ?? new Set<string>();
    for (const node of nodes) {
      const mergedAncestor = mergedSubgraphOfNode.get(node.id);
      if (!inside.has(node.id) && (mergedAncestor === undefined || !ownAncestors.has(mergedAncestor)) && rectsOverlap(boxOf(node), outer)) {
        found.push({ detail: `non-descendant node ${node.id} overlaps ${subgraph.id}`, rule: 'overlap', subgraph: subgraph.id });
      }
    }
  }
  subgraphs.forEach((one, index) => {
    const boxOne = boxOf(one);
    for (const two of subgraphs.slice(index + 1)) {
      const related = ancestors.get(one.id)?.has(two.id) === true || ancestors.get(two.id)?.has(one.id) === true;
      if (!related && rectsOverlap(boxOne, boxOf(two))) {
        found.push({ detail: `${one.id} overlaps ${two.id}`, rule: 'overlap', subgraph: one.id });
      }
    }
  });

  return found;
}

/** Options for `checkSharedGrid`. */
export interface SharedGridOptions {
  readonly endpointsOnVertices?: boolean;
  readonly origin?: Point;
}

/**
 * Checks that every routed polyline follows one shared octilinear grid of spacing `pitch`: every endpoint sits on an orthogonal grid vertex unless `endpointsOnVertices` is false, and every segment runs along a grid line (horizontal, vertical or at 45 degrees at spacing `pitch`), keeping bends at grid intersections.
 * @param routes - Every routed edge.
 * @param pitch - The grid spacing.
 * @param options - Options controlling endpoint checks and the grid origin.
 * @returns Every grid violation found; empty when all edges lie on the shared grid.
 */
export function checkSharedGrid(routes: readonly RoutedEdge[], pitch: number, options: SharedGridOptions = {}): readonly Violation[] {
  const endpointsOnVertices = options.endpointsOnVertices ?? true;
  const origin = options.origin ?? { x: 0, y: 0 };
  const found: Violation[] = [];
  for (const route of routes) {
    const key = edgeKey(route);
    const simple = simplify(route.points);
    const ends = endpointsOnVertices ? [simple[0], simple.at(-1)].filter((point): point is Point => point !== undefined) : [];
    for (const point of ends) {
      if (!onGrid(point.x - origin.x, pitch) || !onGrid(point.y - origin.y, pitch)) {
        found.push({ detail: `vertex (${String(point.x)}, ${String(point.y)}) is off the ${String(pitch)}-unit grid`, edge: key, rule: 'grid' });
      }
    }
    for (const [a, b] of segmentsOf(simple)) {
      if (!isOnOctilinearGrid(a, b, pitch, origin)) {
        found.push({ detail: `segment (${String(a.x)}, ${String(a.y)}) to (${String(b.x)}, ${String(b.y)}) is off the ${String(pitch)}-unit octilinear grid`, edge: key, rule: 'grid' });
      }
    }
  }

  return found;
}

import { NODE_CLEARANCE, visitNearbySegments } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import type { Point } from './routing';

/* Hops: where two drawn edges cross, one of them jumps the other with a small semicircle, so a reader can tell a crossing from a junction. Which edge hops is fixed by the orientations of the two crossing segments, so each crossing is hopped exactly once and the choice never depends on the order the edges come in. Pure functions of the routed polylines, so they need no digest of their own: the routes are memoised and checked, and these are tested for their invariants. */

/** The radius of a hop. An edge runs at least one grid pitch from every box it does not end at and leaves its own ends straight out, so a hop of this radius keeps `NODE_CLEARANCE` from every box; and two crossings on one diagonal can lie half a diagonal step apart, so two hops of this radius on one segment never overlap. */
export const HOP_RADIUS = GRID_PITCH - NODE_CLEARANCE;

/** An edge to hop: its key and its polyline. */
export interface HopEdge {
  readonly id: string;
  readonly points: readonly Point[];
}

/** One hop: the key of the edge that jumps and the crossing it jumps at. */
export interface Hop {
  readonly edge: string;
  readonly at: Point;
}

/* Below this a parameter along a segment counts as its end, so a meeting at a shared vertex or a bend is no crossing. */
const ENDS = 1e-9;
/* Decimal places a hop's point is rounded to, so equal crossings found from either segment compare equal. */
const PRECISION = 1000;

/* Each orientation's rank: the lower of two crossing segments hops. */
const RANK = { falling: 1, horizontal: 0, rising: 2, vertical: 3 } as const;

/* The rank of a segment's orientation in the order that decides which of two crossing segments hops: horizontal, then the falling diagonal, then the rising one, then vertical. Two crossing segments never share an orientation, so the lower rank always hops and the vertical never does. */
function rank(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) < ENDS) {
    return RANK.horizontal;
  }
  if (Math.abs(dx) < ENDS) {
    return RANK.vertical;
  }

  return dx * dy > 0 ? RANK.falling : RANK.rising;
}

/* Where two segments cross at a point inside both, or undefined when they do not, meet only at an end, or are parallel. */
function crossing(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const denominator = r.x * s.y - r.y * s.x;
  if (Math.abs(denominator) < ENDS) {
    return undefined;
  }
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / denominator;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / denominator;
  if (t <= ENDS || t >= 1 - ENDS || u <= ENDS || u >= 1 - ENDS) {
    return undefined;
  }

  return { x: Math.round((a.x + t * r.x) * PRECISION) / PRECISION, y: Math.round((a.y + t * r.y) * PRECISION) / PRECISION };
}

/**
 * Every hop a set of edges needs: one per pair of crossing segments, on the segment whose orientation ranks first (horizontal, falling diagonal, rising diagonal, vertical).
 * @param edges - The edges, each with its polyline.
 * @returns The hops, ordered by edge key and then along the edge, the same for any order of `edges`.
 */
export function hopsOf(edges: readonly HopEdge[]): readonly Hop[] {
  const segments = edges.flatMap((edge) => edge.points.slice(1).map((end, index) => ({ a: edge.points[index] ?? end, b: end, edge: edge.id, index })));
  const hops: (Hop & { readonly index: number; readonly along: number })[] = [];
  visitNearbySegments(segments, 0, (one, two) => {
    if (one.edge === two.edge) {
      return;
    }
    const point = crossing(one.a, one.b, two.a, two.b);
    if (point !== undefined) {
      const hopper = rank(one.a, one.b) < rank(two.a, two.b) ? one : two;
      hops.push({ along: Math.hypot(point.x - hopper.a.x, point.y - hopper.a.y), at: point, edge: hopper.edge, index: hopper.index });
    }
  });

  return hops
    .sort((p, q) => (p.edge < q.edge ? -1 : p.edge > q.edge ? 1 : p.index - q.index || p.along - q.along))
    .map(({ at, edge }) => ({ at, edge }));
}

/** Attach jumps to the routes on screen. A hidden route no longer needs a crossing. */
export function withHops<T extends HopEdge>(edges: readonly T[]): readonly (T & { readonly hops: readonly Point[] })[] {
  const hops = new Map<string, Point[]>();
  for (const { at, edge } of hopsOf(edges)) {
    const points = hops.get(edge) ?? [];
    points.push(at);
    hops.set(edge, points);
  }

  return edges.map((edge) => ({ ...edge, hops: hops.get(edge.id) ?? [] }));
}

/**
 * An edge's SVG path data with a hop at each of its crossings: the polyline as `M` and `L` commands, each hop a line to `HOP_RADIUS` before the crossing and a semicircular arc to `HOP_RADIUS` after it, bulging up the screen (to the left of a segment heading right), so every hop on the drawing faces the same way.
 * @param points - The edge's polyline.
 * @param hops - The points along it where it hops, each inside one of its segments; a segment that hops is never vertical.
 * @returns The path data.
 * @throws Error - when the polyline has no points.
 */
export function hoppedPathData(points: readonly Point[], hops: readonly Point[]): string {
  const [first, ...rest] = points;
  if (first === undefined) {
    throw new Error('an edge to draw has no points');
  }
  const commands = [`M${String(first.x)} ${String(first.y)}`];
  let previous = first;
  for (const point of rest) {
    const length = Math.hypot(point.x - previous.x, point.y - previous.y);
    const unit = { x: (point.x - previous.x) / length, y: (point.y - previous.y) / length };
    const start = previous;
    const on = hops
      .map((hop) => ({ along: (hop.x - start.x) * unit.x + (hop.y - start.y) * unit.y, hop }))
      .filter(({ along, hop }) => along > 0 && along < length && Math.abs((hop.x - start.x) * unit.y - (hop.y - start.y) * unit.x) < 1 / PRECISION)
      .sort((p, q) => p.along - q.along);
    for (const { hop } of on) {
      const into = { x: hop.x - HOP_RADIUS * unit.x, y: hop.y - HOP_RADIUS * unit.y };
      const out = { x: hop.x + HOP_RADIUS * unit.x, y: hop.y + HOP_RADIUS * unit.y };
      commands.push(`L${fixed(into.x)} ${fixed(into.y)}`, `A${String(HOP_RADIUS)} ${String(HOP_RADIUS)} 0 0 ${unit.x > 0 ? '1' : '0'} ${fixed(out.x)} ${fixed(out.y)}`);
    }
    commands.push(`L${String(point.x)} ${String(point.y)}`);
    previous = point;
  }

  return commands.join('');
}

/* A coordinate to a thousandth, as drawn points are. */
function fixed(value: number): string {
  return String(Math.round(value * PRECISION) / PRECISION);
}

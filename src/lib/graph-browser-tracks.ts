import type { RouteEdge, RouteNode, RouteSubgraph, RoutedEdge } from './graph-route-check';
import { HOP_RADIUS, hopsOf } from './graph-hops';
import { TRACK_CLEARANCE, ancestorSubgraphsByNode, headerBoxOf, boxOf, edgeKey, segmentsOf } from './graph-route-check';
import { DIRECTIONS, GRID_PITCH, LINES, stepOf } from './graph-route-grid';
import { TOUCH } from './routing';
import type { Point, Rect } from './routing';

/**
 * The search uses grid pitches. In every direction the projection on the
 * normal identifies a track. The other coordinate is distance along it.
 */
export interface Heading extends Point {
  readonly index: number;
  readonly sign: number;
}

const headings = Array.from({ length: DIRECTIONS }, (_, index): Heading => {
  const [dx, dy] = stepOf(index);
  const scale = dx && dy ? Math.SQRT1_2 : 1;

  return { index, sign: index < LINES ? 1 : -1, x: dx * scale, y: dy * scale };
});

export function heading(index: number): Heading {
  const result = headings[(index + DIRECTIONS) % DIRECTIONS];
  if (!result) {
    throw new Error('unknown graph heading');
  }

  return result;
}

export const along = (d: Heading, x: number, y: number): number => x * d.x + y * d.y;
export const across = (d: Heading, x: number, y: number): number => y * d.x - x * d.y;

export function inPitches(box: Rect): Rect {
  return { bottom: box.bottom / GRID_PITCH, left: box.left / GRID_PITCH, right: box.right / GRID_PITCH, top: box.top / GRID_PITCH };
}

export interface Ray extends Point {
  readonly direction: Heading;
  readonly offset: number;
  readonly start: number;
}

const CLEARANCE = TRACK_CLEARANCE / GRID_PITCH;
const HOP_GAP = 2 * HOP_RADIUS / GRID_PITCH;
export const TURN_CLEARANCE = CLEARANCE * Math.SQRT2 + TOUCH;
const WALL = -1;
const LAZY_LIMIT = 8;
const normalise = ({ x, y }: Point): Point => ({ x: x / GRID_PITCH, y: y / GRID_PITCH });
const CROSSING = 0;
/* Boxes and the routes the caller supplied belong to nobody, so no search may displace them. */
const FIXED = 0;

interface Interval {
  readonly kind: number;
  readonly low: number;
  readonly high: number;
  readonly owner: number;
}

/** A place where a ray meets a route that may be displaced. A clean crossing displaces nothing, unless the ray turns too close to it. */
export interface Conflict {
  readonly at: number;
  readonly cost: number;
  readonly crossing: boolean;
}

/** The cost of displacing the route a given owner laid. */
export type Toll = (owner: number) => number;

/* One straight part of a route. */
interface Run {
  readonly a: Point;
  readonly b: Point;
  readonly owner: number;
}

/** Index blocked intervals on the four families of tracks, without allocating the grid intersections. */
export class Tracks {
  readonly crossings: number[] = [];

  /** Displaceable routes the last ray meets, in no particular order. Always empty without a toll. */
  readonly conflicts: Conflict[] = [];

  private toll: Toll | undefined;

  private readonly spans = new Map<number, Interval[]>();

  private readonly loaded = new Set<number>();

  private saved: readonly Run[] = [];

  private readonly groups: ReadonlyMap<string, number>;

  private readonly allowed: Uint8Array;

  private readonly hierarchy: ReturnType<typeof ancestorSubgraphsByNode>;

  constructor(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[]) {
    this.hierarchy = ancestorSubgraphsByNode(subgraphs);
    this.groups = new Map(subgraphs.map(({ id }, index) => [id, index + 1]));
    this.allowed = new Uint8Array(subgraphs.length + 1);
    for (const node of nodes) {
      if (!this.hierarchy.mergedSubgraphOfNode.has(node.id)) {
        this.block(inPitches(boxOf(node)));
      }
    }
    for (const group of subgraphs) {
      this.block(inPitches(boxOf(group)), this.groups.get(group.id));
      this.block(inPitches(headerBoxOf(group)));
    }
  }

  /** Only a group containing an endpoint can be traversed. */
  allow({ from, to }: RouteEdge): void {
    this.allowed.fill(0);
    for (const id of [from, to]) {
      for (const parent of this.hierarchy.ancestorsByNode.get(id) ?? []) {
        this.allowed[this.groups.get(parent) ?? 0] = 1;
      }
    }
  }

  /**
   * Let rays pass the displaceable routes, each at a cost.
   * @param toll - The cost for each owner, or undefined to make every route solid again.
   */
  charge(toll: Toll | undefined): void {
    this.toll = toll;
  }

  inward(id: string): boolean {
    const group = this.hierarchy.mergedSubgraphOfNode.get(id);

    return group !== undefined && this.allowed[this.groups.get(group) ?? 0] === 1;
  }

  private add(family: number, index: number, interval: Interval): void {
    const key = index * LINES + family;
    const entries = this.spans.get(key);
    if (entries) {
      entries.push(interval);
    } else {
      this.spans.set(key, [interval]);
    }
  }

  /* Clip each line to the box, leaving one pitch for clearance and a hop. */
  private block(box: Rect, kind = WALL): void {
    const l = box.left - 1 + TOUCH;
    const r = box.right + 1 - TOUCH;
    const t = box.top - 1 + TOUCH;
    const b = box.bottom + 1 - TOUCH;
    const diagonal = Math.SQRT2;
    for (let k = Math.ceil(t); k <= b; k += 1) {
      this.add(0, k, { high: r, kind, low: l, owner: FIXED });
    }
    for (let k = Math.ceil(-r); k <= -l; k += 1) {
      this.add(2, k, { high: b, kind, low: t, owner: FIXED });
    }
    for (let k = Math.ceil((t - r) / diagonal); k <= (b - l) / diagonal; k += 1) {
      this.add(1, k, { high: Math.min(r * diagonal + k, b * diagonal - k), kind, low: Math.max(l * diagonal + k, t * diagonal - k), owner: FIXED });
    }
    for (let k = Math.ceil(-(r + b) / diagonal); k <= -(l + t) / diagonal; k += 1) {
      this.add(LINES - 1, k, { high: Math.min(-l * diagonal - k, b * diagonal + k), kind, low: Math.max(-r * diagonal - k, t * diagonal + k), owner: FIXED });
    }
  }

  /**
   * A short edit touches only a handful of tracks. Project the cached
   * segments onto just those tracks, once each. A long run is faster with
   * the entire index built up front.
   */
  restore(edges: readonly RoutedEdge[], missing: number): void {
    if (missing > LAZY_LIMIT) {
      for (const edge of edges) {
        this.occupy(edge.points);
      }

      return;
    }
    for (const { at } of hopsOf(edges.map((edge) => ({ id: edgeKey(edge), points: edge.points })))) {
      this.reserveHop(normalise(at), FIXED);
    }
    this.saved = edges.flatMap(({ points }) => segmentsOf(points.map(normalise)).map(([a, b]) => ({ a, b, owner: FIXED })));
  }

  private line(family: number, index: number): readonly Interval[] {
    const key = index * LINES + family;
    if (this.saved.length && !this.loaded.has(key)) {
      const d = heading(family);
      for (const run of this.saved) {
        const { a, b } = run;
        const first = across(d, a.x, a.y);
        const last = across(d, b.x, b.y);
        if (index >= Math.min(first, last) - CLEARANCE && index <= Math.max(first, last) + CLEARANCE) {
          this.project(run, d, index);
        }
      }
      this.loaded.add(key);
    }

    return this.spans.get(key) ?? [];
  }

  /* A third line through a crossing would stack one hop on another. */
  private reserveHop({ x, y }: Point, owner: number): void {
    for (let i = 0; i < LINES; i += 1) {
      const d = heading(i);
      const k = across(d, x, y);
      const t = along(d, x, y);
      for (let line = Math.ceil(k - HOP_GAP); line <= k + HOP_GAP; line += 1) {
        this.add(i, line, { high: t + HOP_GAP, kind: WALL, low: t - HOP_GAP, owner });
      }
    }
  }

  private protectHops(a: Point, b: Point, owner: number): void {
    const family = Math.abs(a.y - b.y) < TOUCH ? 0 : Math.abs(a.x - b.x) < TOUCH ? 2 : (a.x - b.x) * (a.y - b.y) > 0 ? 1 : LINES - 1;
    const axis = heading(family);
    const index = Math.round(across(axis, a.x, a.y));
    const first = along(axis, a.x, a.y);
    const last = along(axis, b.x, b.y);
    for (const span of this.line(family, index)) {
      const s = (span.high + span.low) / 2;
      if (span.kind === CROSSING && s > Math.min(first, last) && s < Math.max(first, last)) {
        this.reserveHop({ x: s * axis.x - index * axis.y, y: s * axis.y + index * axis.x }, owner);
      }
    }
  }

  /* Project one occupied run onto the tracks it can meet. A crossing in
     the interior may be traversed straight through. Ends are solid. */
  private project({ a, b, owner }: Run, d: Heading, only?: number): void {
    const i = d.index;
    const k1 = across(d, a.x, a.y);
    const k2 = across(d, b.x, b.y);
    const s1 = along(d, a.x, a.y);
    const s2 = along(d, b.x, b.y);
    if (Math.abs(k1 - k2) < TOUCH) {
      this.add(i, Math.round(k1), { high: Math.max(s1, s2) + CLEARANCE, kind: WALL, low: Math.min(s1, s2) - CLEARANCE, owner });

      return;
    }
    const slope = (s2 - s1) / (k2 - k1);
    const scale = Math.abs(slope) < TOUCH ? 1 : Math.SQRT2;
    const min = Math.min(k1, k2);
    const max = Math.max(k1, k2);
    for (let k = only ?? Math.ceil(min - CLEARANCE); k <= (only ?? max + CLEARANCE); k += 1) {
      const centre = s1 + (k - k1) * slope;
      const inside = Math.min(k - min, max - k) * scale >= 1 - TOUCH;
      this.add(i, k, { high: centre + CLEARANCE * scale, kind: inside ? CROSSING : WALL, low: centre - CLEARANCE * scale, owner });
    }
  }

  /**
   * Take the tracks under a route.
   * @param points - Its vertices in drawing units.
   * @param owner - A positive number for a route a later search may displace.
   */
  occupy(points: readonly Point[], owner = FIXED): void {
    for (const [a, b] of segmentsOf(points.map(normalise))) {
      this.protectHops(a, b, owner);
      for (let i = 0; i < LINES; i += 1) {
        this.project({ a, b, owner }, heading(i));
      }
    }
  }

  /**
   * Find the routes a path cannot share the drawing with. A clean crossing is no conflict.
   * @param points - Vertices of a path found with a toll, in drawing units.
   * @returns The owners of the displaceable routes in its way.
   */
  blockers(points: readonly Point[]): ReadonlySet<number> {
    const owners = new Set<number>();
    for (const [a, b] of segmentsOf(points.map(normalise))) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const direction = headings.find((d) => Math.abs(across(d, dx, dy)) < TOUCH && along(d, dx, dy) > 0);
      if (!direction) {
        throw new Error('graph path leaves its tracks');
      }
      const { sign } = direction;
      const start = along(direction, a.x, a.y);
      const crossed: { readonly at: number; readonly owner: number }[] = [];
      for (const { high, kind, low, owner } of this.line(direction.index % LINES, Math.round(across(direction, a.x, a.y)) * sign)) {
        const at = sign * (low + high) / 2 - start;
        const half = (high - low) / 2;
        if (kind === CROSSING && at >= TURN_CLEARANCE && at <= length - TURN_CLEARANCE) {
          crossed.push({ at, owner });
        } else if (owner !== FIXED && at + half > 0 && at - half < length) {
          owners.add(owner);
        }
      }
      // Two arcs on this path need room between them. At most one of the two can be fixed, and that has the lower number.
      crossed.sort((one, two) => one.at - two.at);
      for (const [index, { at, owner }] of crossed.entries()) {
        const next = crossed[index + 1];
        if (next && next.at - at < HOP_GAP) {
          owners.add(Math.max(owner, next.owner));
        }
      }
    }

    return owners;
  }

  /** Distance to the first obstruction, with the crossings and any conflicts along the ray. */
  reach(ray: Ray, stub: number, limit: number): number {
    const { conflicts, crossings, toll } = this;
    const { direction, offset, start } = ray;
    const { sign } = direction;
    const spans = this.line(direction.index % LINES, offset * sign);
    /* Never translate an already routed map. A translation along an axis
       would move every diagonal off its track. The far sides may grow. */
    let end = limit;
    if (direction.x < 0) {
      end = Math.min(end, (1 - ray.x) / direction.x);
    }
    if (direction.y < 0) {
      end = Math.min(end, (1 - ray.y) / direction.y);
    }
    crossings.length = 0;
    conflicts.length = 0;
    for (const span of spans) {
      const high = (sign === 1 ? span.high : -span.low) - start;
      const low = (sign === 1 ? span.low : -span.high) - start;
      if (high < stub || low > end || (span.kind > 0 && this.allowed[span.kind] === 1)) {
        continue;
      }
      const crossing = span.kind === CROSSING && low >= -TOUCH;
      if (toll && span.owner !== FIXED) {
        conflicts.push({ at: crossing ? (low + high) / 2 : low, cost: toll(span.owner), crossing });
      } else if (crossing) {
        crossings.push((low + high) / 2);
      } else {
        end = low;
        if (end <= TOUCH) {
          return end;
        }
      }
    }
    if (crossings.length > 1) {
      crossings.sort((a, b) => a - b);
      let last = -Infinity;
      for (const crossing of crossings) {
        if (crossing - last < HOP_GAP) {
          return Math.min(end, last - TURN_CLEARANCE);
        }
        last = crossing;
      }
    }

    return end;
  }
}

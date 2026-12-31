import { NODE_MIN_HEIGHT, SIZE_STEP } from './graph-label';
import { TOUCH, routeAround, segmentsCross } from './routing';
import type { Point, Rect } from './routing';

/* A deterministic force-directed layout with obstacle-avoiding edge routing. Everything here is a pure function of the nodes and edges: no random numbers, no clock, and every loop runs over inputs sorted by id, so the same graph gives the same drawing on every run. */

const TYPICAL_STEPS = 5;

/** A typical node box width, used to size the layout's spacing and by tests. */
export const BOX_WIDTH = TYPICAL_STEPS * SIZE_STEP;

/** The least height across all node kinds. */
export const BOX_HEIGHT = NODE_MIN_HEIGHT;

/** Landscape aspect ratio used by force layout so boxes fill a widescreen canvas smoothly across both single- and multi-line nodes. */
export const BOX_ASPECT = 3;

/* The least distance an edge keeps from every node it does not end at. */
export const CLEARANCE = 10;

/* The width of the channel an edge needs between two clearances. */
const CHANNEL = 12;
/** The least gap between two node boxes, and the layout's gap when none is given: room for a clearance on each side of an edge that passes between them, so the inflated boxes never overlap and a route always exists. */
export const MIN_GAP = 2 * CLEARANCE + CHANNEL;
const MARGIN = 32;
const FORCE_ITERATIONS = 260;
/* The fewest overlap-removal rounds tried, and how many more each node adds: a crowded graph needs rounds in proportion to the boxes that have to find room, so a fixed count that suits a small graph throws on a larger one. */
const SEPARATION_ROUNDS = 400;
const SEPARATION_ROUNDS_PER_NODE = 8;
const SWAP_ROUNDS = 6;
const HALF_STEP = 0.5;
const QUARTER_STEP = 0.25;
const STEP_FRACTIONS = [1, HALF_STEP, QUARTER_STEP] as const;
const DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;
const IDEAL_EDGE = 150;
const REPULSION_RANGE = 520;
const COOLING = 0.985;
const START_STEP = 60;
const EPSILON = 1e-9;
const HALF = 2;
const ROUTING = { segmentsCross, touch: TOUCH };

export interface ForceNode {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

/** A node box's size. */
export interface Size {
  readonly width: number;
  readonly height: number;
}

/* The distance two box centres need on each axis for their boxes to keep `gap` apart. */
function needOf(a: Size, b: Size, gap: number): Point {
  return { x: (a.width + b.width) / HALF + gap, y: (a.height + b.height) / HALF + gap };
}

/* A node's size, which every id the layout handles has. */
function sizeOf(sizes: ReadonlyMap<string, Size>, id: string): Size {
  const size = sizes.get(id);
  if (size === undefined) {
    throw new Error(`no size for ${id}`);
  }

  return size;
}

export interface ForceEdge {
  readonly from: string;
  readonly to: string;
}

export interface ForceLayout {
  /* Centre of every node's box. */
  readonly centres: ReadonlyMap<string, Point>;
  /* The drawn path of each edge, keyed `from>to`, from one node's centre to the other's through the free space between boxes. */
  readonly routes: ReadonlyMap<string, readonly Point[]>;
  readonly width: number;
  readonly height: number;
}

/**
 * The key an edge's route is stored under.
 * @param edge - The edge.
 * @returns `from>to`.
 */
export function routeKey(edge: ForceEdge): string {
  return `${edge.from}>${edge.to}`;
}

function boxAt(centre: Point, size: Size): Rect {
  return { bottom: centre.y + size.height / HALF, left: centre.x - size.width / HALF, right: centre.x + size.width / HALF, top: centre.y - size.height / HALF };
}

/**
 * How many pairs of routes cross, not counting two routes that meet only at a node they share.
 * @param edges - The edges.
 * @param routes - Each edge's polyline, by `routeKey`.
 * @returns The crossing count.
 */
export function countCrossings(edges: readonly ForceEdge[], routes: ReadonlyMap<string, readonly Point[]>): number {
  let crossings = 0;
  for (let i = 0; i < edges.length; i += 1) {
    const first = edges[i];
    const one = first === undefined ? undefined : routes.get(routeKey(first));
    for (let j = i + 1; j < edges.length; j += 1) {
      const second = edges[j];
      const two = second === undefined ? undefined : routes.get(routeKey(second));
      if (first === undefined || second === undefined || one === undefined || two === undefined) {
        continue;
      }
      if (first.from === second.from || first.from === second.to || first.to === second.from || first.to === second.to) {
        continue;
      }
      crossings += polylineCrossings(one, two);
    }
  }

  return crossings;
}

function polylineCrossings(one: readonly Point[], two: readonly Point[]): number {
  const { segmentsCross: checkCross } = ROUTING;
  let count = 0;
  for (let i = 0; i + 1 < one.length; i += 1) {
    for (let j = 0; j + 1 < two.length; j += 1) {
      const a = one[i];
      const b = one[i + 1];
      const c = two[j];
      const d = two[j + 1];
      if (a !== undefined && b !== undefined && c !== undefined && d !== undefined && checkCross(a, b, c, d)) {
        count += 1;
      }
    }
  }

  return count;
}

/* The cosine and sine of the golden angle, 2.399963229728653 radians, written out so no layout step calls Math.cos or Math.sin, which are not correctly rounded and give different last bits on different processors. */
const GOLDEN_COS = -0.7373688780783197;
const GOLDEN_SIN = 0.6754902942615238;

/* Each node's start on a golden-angle spiral, the angle advanced by rotating the previous direction by GOLDEN_COS and GOLDEN_SIN: basic arithmetic and Math.sqrt only, so every processor starts from the same bits. */
function startPositions(ids: readonly string[]): Map<string, Point> {
  const positions = new Map<string, Point>();
  let direction = { x: 1, y: 0 };
  ids.forEach((id, index) => {
    const radius = START_STEP * Math.sqrt(index + 1);
    positions.set(id, { x: radius * direction.x, y: radius * direction.y });
    direction = { x: direction.x * GOLDEN_COS - direction.y * GOLDEN_SIN, y: direction.x * GOLDEN_SIN + direction.y * GOLDEN_COS };
  });

  return positions;
}

/* Boxes are wide, so distance is measured with x squeezed by the least box's aspect: nodes then spread into the room they occupy rather than stacking in columns, and the drawing comes out wider than tall, the shape of the landscape window it is fitted to. */
const ASPECT = BOX_WIDTH / BOX_HEIGHT;

function force(ids: readonly string[], edges: readonly ForceEdge[], positions: Map<string, Point>): void {
  const count = ids.length;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const pushX = new Float64Array(count);
  const pushY = new Float64Array(count);
  const indexById = new Map<string, number>();
  for (let i = 0; i < count; i += 1) {
    const id = ids[i] ?? '';
    const at = positions.get(id);
    if (at !== undefined) {
      indexById.set(id, i);
      xs[i] = at.x;
      ys[i] = at.y;
    }
  }
  const indexedEdges: { readonly from: number; readonly to: number }[] = [];
  for (const edge of edges) {
    const from = indexById.get(edge.from);
    const to = indexById.get(edge.to);
    if (from !== undefined && to !== undefined) {
      indexedEdges.push({ from, to });
    }
  }
  let step = START_STEP;
  for (let round = 0; round < FORCE_ITERATIONS; round += 1) {
    pushX.fill(0);
    pushY.fill(0);
    for (let i = 0; i < count; i += 1) {
      const ax = xs[i] ?? 0;
      const ay = ys[i] ?? 0;
      let pix = pushX[i] ?? 0;
      let piy = pushY[i] ?? 0;
      for (let j = i + 1; j < count; j += 1) {
        const dx = (ax - (xs[j] ?? 0)) / ASPECT;
        const dy = ay - (ys[j] ?? 0);
        const distance = Math.max(Math.hypot(dx, dy), 1);
        const magnitude = (REPULSION_RANGE * REPULSION_RANGE) / (distance * distance);
        const fx = (dx / distance) * magnitude * ASPECT;
        const fy = (dy / distance) * magnitude;
        pix += fx;
        piy += fy;
        pushX[j] = (pushX[j] ?? 0) - fx;
        pushY[j] = (pushY[j] ?? 0) - fy;
      }
      pushX[i] = pix;
      pushY[i] = piy;
    }
    for (const edge of indexedEdges) {
      const { from, to } = edge;
      const dx = ((xs[to] ?? 0) - (xs[from] ?? 0)) / ASPECT;
      const dy = (ys[to] ?? 0) - (ys[from] ?? 0);
      const distance = Math.max(Math.hypot(dx, dy), 1);
      const magnitude = ((distance - IDEAL_EDGE) * distance) / IDEAL_EDGE;
      const fx = (dx / distance) * magnitude * ASPECT;
      const fy = (dy / distance) * magnitude;
      pushX[from] = (pushX[from] ?? 0) + fx;
      pushY[from] = (pushY[from] ?? 0) + fy;
      pushX[to] = (pushX[to] ?? 0) - fx;
      pushY[to] = (pushY[to] ?? 0) - fy;
    }
    for (let i = 0; i < count; i += 1) {
      const px = pushX[i] ?? 0;
      const py = pushY[i] ?? 0;
      const length = Math.max(Math.hypot(px, py), EPSILON);
      const move = Math.min(length, step);
      xs[i] = (xs[i] ?? 0) + (px / length) * move;
      ys[i] = (ys[i] ?? 0) + (py / length) * move;
    }
    step *= COOLING;
  }
  for (let i = 0; i < count; i += 1) {
    const id = ids[i] ?? '';
    if (indexById.has(id)) {
      positions.set(id, { x: xs[i] ?? 0, y: ys[i] ?? 0 });
    }
  }
}

/**
 * How many overlap-removal rounds to allow for a graph: a base count, or more in proportion to the boxes that have to find room.
 * @param nodeCount - The number of nodes in the graph.
 * @returns The most rounds the pushing pass may use before `legalise` settles what is left.
 */
export function separationRounds(nodeCount: number): number {
  return Math.max(SEPARATION_ROUNDS, nodeCount * SEPARATION_ROUNDS_PER_NODE);
}

interface Placed {
  readonly at: Point;
  readonly size: Size;
}

/* Whether a box of `size` centred at `at` comes closer than `gap` to a placed box on both axes, so the two break the gap. */
function clash(at: Point, size: Size, other: Placed, gap: number): boolean {
  const need = needOf(size, other.size, gap);

  return Math.abs(at.x - other.at.x) < need.x && Math.abs(at.y - other.at.y) < need.y;
}

/* The place nearest `at` along one axis, in the positive direction only, where a box of `size` clashes with no box in `placed`: each step jumps past the clashing box furthest along, so it moves strictly forward and ends within one step per placed box. */
function clearAlong(box: Placed, placed: readonly Placed[], gap: number, axis: 'x' | 'y'): Point {
  const { touch } = ROUTING;
  const { at, size } = box;
  let here = at;
  for (let blockers = placed.filter((other) => clash(here, size, other, gap)); blockers.length > 0; blockers = placed.filter((other) => clash(here, size, other, gap))) {
    const past = Math.max(...blockers.map((other) => other.at[axis] + needOf(size, other.size, gap)[axis] + touch));
    here = axis === 'x' ? { x: past, y: here.y } : { x: here.x, y: past };
  }

  return here;
}

/**
 * Gives every box the least gap from every other, which always succeeds: boxes are taken in id order, and a box that clashes with one already placed moves right or down, whichever is the shorter move, past every box it clashes with. A layout whose boxes already keep the gap is returned unchanged.
 * @param sizes - Each node's box size, by id; its ids are the boxes placed.
 * @param positions - Box centres by id, changed in place.
 * @param gap - The least space between two boxes on the axis that separates them.
 * @throws Error - when an id has no position.
 */
export function legalise(sizes: ReadonlyMap<string, Size>, positions: Map<string, Point>, gap: number): void {
  const placed: Placed[] = [];
  for (const id of [...sizes.keys()].sort()) {
    const at = positions.get(id);
    if (at === undefined) {
      throw new Error(`no position for ${id}`);
    }
    const size = sizeOf(sizes, id);
    const right = clearAlong({ at, size }, placed, gap, 'x');
    const down = clearAlong({ at, size }, placed, gap, 'y');
    const kept = right.x - at.x <= down.y - at.y ? right : down;
    positions.set(id, kept);
    placed.push({ at: kept, size });
  }
}

/* Pushes every pair of boxes apart, moving along the axis of least overlap, for up to `separationRounds` rounds or until every pair has the least gap; `legalise` then settles any pair the rounds left too close, which on some graphs they do when pushes cycle. */
function separate(ids: readonly string[], sizes: ReadonlyMap<string, Size>, positions: Map<string, Point>, gap: number): void {
  const { touch } = ROUTING;
  const count = ids.length;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const widths = new Float64Array(count);
  const heights = new Float64Array(count);
  const present = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const id = ids[i] ?? '';
    const at = positions.get(id);
    if (at !== undefined) {
      const size = sizeOf(sizes, id);
      present[i] = 1;
      xs[i] = at.x;
      ys[i] = at.y;
      widths[i] = size.width;
      heights[i] = size.height;
    }
  }
  const rounds = separationRounds(count);
  let settled = false;
  for (let round = 0; round < rounds; round += 1) {
    let moved = false;
    for (let i = 0; i < count; i += 1) {
      if (present[i] === 0) {
        continue;
      }
      let ax = xs[i] ?? 0;
      let ay = ys[i] ?? 0;
      const widthA = widths[i] ?? 0;
      const heightA = heights[i] ?? 0;
      for (let j = i + 1; j < count; j += 1) {
        if (present[j] === 0) {
          continue;
        }
        const bx = xs[j] ?? 0;
        const overlapX = (widthA + (widths[j] ?? 0)) / HALF + gap - Math.abs(ax - bx);
        if (overlapX <= 0) {
          continue;
        }
        const by = ys[j] ?? 0;
        const overlapY = (heightA + (heights[j] ?? 0)) / HALF + gap - Math.abs(ay - by);
        if (overlapY <= 0) {
          continue;
        }
        moved = true;
        if (overlapX < overlapY) {
          const shift = (overlapX / HALF + touch) * (ax <= bx ? -1 : 1);
          ax += shift;
          xs[j] = bx - shift;
        } else {
          const shift = (overlapY / HALF + touch) * (ay <= by ? -1 : 1);
          ay += shift;
          ys[j] = by - shift;
        }
      }
      xs[i] = ax;
      ys[i] = ay;
    }
    if (!moved) {
      settled = true;
      break;
    }
  }
  for (let i = 0; i < count; i += 1) {
    if (present[i] === 1) {
      positions.set(ids[i] ?? '', { x: xs[i] ?? 0, y: ys[i] ?? 0 });
    }
  }
  if (!settled) {
    legalise(sizes, positions, gap);
  }
}

/**
 * Routes every edge around the nodes: the shortest path from one node's centre to the other's that bends only at the corners of the other nodes' boxes grown by the clearance and never enters one.
 * @param edges - The edges to route.
 * @param centres - Centre of every node's box.
 * @param sizes - Each node's box size, by id.
 * @returns Each edge's polyline by `routeKey`.
 * @throws Error - when no route exists, which the layout's gap guarantee rules out.
 */
export function routeEdges(edges: readonly ForceEdge[], centres: ReadonlyMap<string, Point>, sizes: ReadonlyMap<string, Size>): ReadonlyMap<string, readonly Point[]> {
  return routeAround(edges, new Map([...centres].map(([id, centre]) => [id, boxAt(centre, sizeOf(sizes, id))] as const)), centres, CLEARANCE);
}

function legal(move: Move, sizes: ReadonlyMap<string, Size>, positions: ReadonlyMap<string, Point>): boolean {
  const { candidate: at, gap, id } = move;
  const size = sizeOf(sizes, id);
  for (const [other, there] of positions) {
    const need = needOf(size, sizeOf(sizes, other), gap);
    if (other !== id && Math.abs(at.x - there.x) < need.x && Math.abs(at.y - there.y) < need.y) {
      return false;
    }
  }

  return true;
}

const shares = (a: ForceEdge, b: ForceEdge): boolean => a.from === b.from || a.from === b.to || a.to === b.from || a.to === b.to;

/* How many straight edges cross the given ones, and how long the given ones are: all that changes when one node moves. */
function around(touching: readonly ForceEdge[], edges: readonly ForceEdge[], positions: ReadonlyMap<string, Point>): { readonly crossings: number; readonly total: number } {
  const { segmentsCross: checkCross } = ROUTING;
  let crossings = 0;
  let total = 0;
  for (const edge of touching) {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (a === undefined || b === undefined) {
      continue;
    }
    total += Math.hypot(a.x - b.x, a.y - b.y);
    for (const other of edges) {
      const c = positions.get(other.from);
      const d = positions.get(other.to);
      if (c !== undefined && d !== undefined && !shares(edge, other) && checkCross(a, b, c, d)) {
        crossings += 1;
      }
    }
  }

  return { crossings, total };
}

interface Move {
  readonly candidate: Point;
  readonly gap: number;
  readonly id: string;
}

/* Moves one node to a candidate place when that lowers the crossings of its edges, or keeps them and shortens the edges; otherwise leaves it where it was. Returns whether the crossings fell. */
function tryMove(move: Move, edges: readonly ForceEdge[], sizes: ReadonlyMap<string, Size>, positions: Map<string, Point>): boolean {
  const { touch } = ROUTING;
  const { candidate, id } = move;
  const at = positions.get(id);
  if (at === undefined || !legal(move, sizes, positions)) {
    return false;
  }
  const touching = edges.filter((edge) => edge.from === id || edge.to === id);
  const before = around(touching, edges, positions);
  positions.set(id, candidate);
  const after = around(touching, edges, positions);
  if (after.crossings < before.crossings || (after.crossings === before.crossings && after.total < before.total - touch)) {
    return after.crossings < before.crossings;
  }
  positions.set(id, at);

  return false;
}

/* The places a node could step to: every direction at every step fraction of its own box, in a fixed order. */
function candidates(at: Point, size: Size, gap: number): readonly Point[] {
  return STEP_FRACTIONS.flatMap((fraction) => DIRECTIONS.map(([dx, dy]) => ({ x: at.x + dx * size.width * fraction, y: at.y + dy * (size.height + gap) * fraction })));
}

/* Tries moving each node a step in each direction, keeping the moves that help. Returns whether any move lowered the crossings. */
/* What a crossing-reduction pass keeps fixed: every box's size and the least gap between two boxes. */
interface Room {
  readonly gap: number;
  readonly sizes: ReadonlyMap<string, Size>;
}

function reduceRound(ids: readonly string[], edges: readonly ForceEdge[], positions: Map<string, Point>, room: Room): boolean {
  const { gap, sizes } = room;
  let improved = false;
  for (const id of ids) {
    const at = positions.get(id);
    if (at === undefined || !edges.some((edge) => edge.from === id || edge.to === id)) {
      continue;
    }
    for (const candidate of candidates(at, sizeOf(sizes, id), gap)) {
      if (tryMove({ candidate, gap, id }, edges, sizes, positions)) {
        improved = true;
      }
    }
  }

  return improved;
}

function reduceCrossings(ids: readonly string[], edges: readonly ForceEdge[], positions: Map<string, Point>, room: Room): void {
  for (let round = 0; round < SWAP_ROUNDS && reduceRound(ids, edges, positions, room); round += 1) {
    /* Each round either lowers the crossings or ends the pass. */
  }
}

function fit(sizes: ReadonlyMap<string, Size>, positions: ReadonlyMap<string, Point>): { readonly centres: Map<string, Point>; readonly width: number; readonly height: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [id, point] of positions) {
    const box = boxAt(point, sizeOf(sizes, id));
    minX = Math.min(minX, box.left);
    minY = Math.min(minY, box.top);
    maxX = Math.max(maxX, box.right);
    maxY = Math.max(maxY, box.bottom);
  }
  const pad = MARGIN + CLEARANCE;
  const shiftX = pad - minX;
  const shiftY = pad - minY;

  return {
    centres: new Map([...positions].map(([id, point]) => [id, { x: point.x + shiftX, y: point.y + shiftY }] as const)),
    height: maxY - minY + HALF * pad,
    width: maxX - minX + HALF * pad,
  };
}

/** What `layoutForce` can be asked: `reduce: false` turns the crossing-reduction pass off, which gives the plain force layout to compare against; `route: false` skips routing straight paths around boxes when the caller uses only the placed centres; `gap` is the least space between two boxes on the axis that separates them, `MIN_GAP` when left out, and a caller that routes edges between the boxes widens it to give each channel more tracks. */
export interface LayoutOptions {
  readonly reduce?: boolean;
  readonly route?: boolean;
  readonly gap?: number;
}

/**
 * Lays a graph out as a force-directed drawing with every node at least a clearance from every other and every edge routed around the nodes it does not end at.
 * @param nodes - The nodes.
 * @param edges - The edges, each between two of the nodes.
 * @param options - See `LayoutOptions`.
 * @returns Box centres, routed edges and the extent of the drawing.
 * @throws Error - when an edge names a node that is not in `nodes`.
 */
export function layoutForce(nodes: readonly ForceNode[], edges: readonly ForceEdge[], options: LayoutOptions = {}): ForceLayout {
  const ids = nodes.map((node) => node.id).sort();
  const known = new Set(ids);
  const sizes = new Map(nodes.map((node) => [node.id, { height: node.height, width: node.width }] as const));
  const sorted = [...edges].sort((a, b) => routeKey(a).localeCompare(routeKey(b)));
  for (const edge of sorted) {
    if (!known.has(edge.from) || !known.has(edge.to)) {
      throw new Error(`the edge ${routeKey(edge)} names a node that is not in the graph`);
    }
  }
  const positions = startPositions(ids);
  force(ids, sorted, positions);
  const gap = options.gap ?? MIN_GAP;
  if (gap < MIN_GAP) {
    throw new Error(`a gap of ${String(gap)} between boxes leaves no channel for an edge; the least is ${String(MIN_GAP)}`);
  }
  separate(ids, sizes, positions, gap);
  if (options.reduce !== false) {
    reduceCrossings(ids, sorted, positions, { gap, sizes });
  }
  const { centres, height, width } = fit(sizes, positions);

  return { centres, height, routes: options.route === false ? new Map() : routeEdges(sorted, centres, sizes), width };
}

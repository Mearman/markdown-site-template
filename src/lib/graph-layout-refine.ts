import { refineCompound } from './graph-layout-refine-compound';
import { routeGraph } from './graph-route';
import { GRID_PITCH } from './graph-route-grid';
import type { RouteResult } from './graph-route';
import { boxOf, segmentsMeet } from './graph-route-check';
import type { RouteEdge, RouteNode, RouteSubgraph } from './graph-route-check';
import { segmentHitsRect } from './routing';

/* Layout refinement on the routing grid: a deterministic local search over node places that lowers the crossings of the straight lines between node centres, then straight-line subgraph cuts (when subgraphs exist), then their total length, before the edges are routed. The router keeps to the layout it is given, so the placement bounds what routing can reach; this stage moves that bound. Moves step on grid alignments so every box keeps its sides on grid lines and keeps each box at least the given gap from every other on the axis that separates them, so the router's channels keep their tracks. Pure: the same input gives the same output. */

/** How many refinement rounds run at most; the search also stops after a round that changes nothing. */
export const REFINE_ROUNDS = 12;

/** How many step lengths a node tries in each direction: 1, 2, 4 and so on doubling, in grid pitches. Near steps settle a node among its neighbours; far ones carry it across a channel to the other side of an edge it crosses. */
export const REFINE_REACH_STEPS = 5;

/** The step lengths a node tries, in grid pitches. */
export const REFINE_REACH: readonly number[] = Array.from({ length: REFINE_REACH_STEPS }, (_, power) => 1 << power);

const DIRECTIONS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const;

const HALF = 2;
const EPSILON = 1e-9;
/* How much one drawing unit of a node's distance from the centroid of its neighbours weighs against one unit of edge length in the polish pass. */
const CENTRING_WEIGHT = 0.5;

/** The straight-line cost of a placement: crossings between straight lines joining the centres of edges that share no node, then their total length. */
export interface StraightCost {
  readonly crossings: number;
  readonly length: number;
}

/** What `refineLayout` returns: the nodes and subgraphs in their refined places, in input order, and the work it did. */
export interface Refined {
  readonly nodes: readonly RouteNode[];
  readonly subgraphs: readonly RouteSubgraph[];
  readonly moves: number;
  readonly rounds: number;
  readonly before: StraightCost;
  readonly after: StraightCost;
  /** How many pairs of straight lines the refinement tested for a meeting: its unit of work. A trial tests each edge it touches once against every other edge and reads the cost before it from the crossings already known, so this is at most three times the number of pairs of edges (the whole cost before and after, and the first table of crossings) plus `touched` times one less than the number of edges. */
  readonly tests: number;
  /** The touched edges summed over every trial whose cost was computed. */
  readonly touched: number;
}

interface Placement {
  readonly nodes: readonly RouteNode[];
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly subgraphs: readonly RouteSubgraph[];
  readonly sxs: Float64Array;
  readonly sys: Float64Array;
  readonly edgeAllowedSubgraphs: readonly Uint8Array[];
  readonly subgraphHits: Uint8Array;
  readonly ends: readonly (readonly [number, number])[];
  readonly incident: readonly (readonly number[])[];
  readonly gap: number;
  /* Per pair of edges (row-major, edges by index), 1 when their straight lines meet in the current placement: kept up to date as moves are kept, so the cost before a trial move is read from it rather than recomputed. */
  readonly meets: Uint8Array;
  /* Per touched edge in a trial, its row of fresh `crosses` results, written into `meets` only when the trial is kept. */
  readonly trial: Uint8Array;
  /* The refinement's work so far: `tests` counts the pairs of straight lines tested with `crosses`, `touched` the touched edges summed over the trials whose cost was computed. */
  readonly adjacent: readonly (readonly number[])[];
  readonly work: { centring: number; tests: number; touched: number };
}

function better(a: StraightCost, b: StraightCost): boolean {
  return a.crossings < b.crossings || (a.crossings === b.crossings && a.length < b.length - EPSILON);
}

function crosses(placement: Placement, one: number, two: number): boolean {
  const { ends, work, xs, ys } = placement;
  work.tests += 1;
  const [a, b] = ends[one] ?? [0, 0];
  const [c, d] = ends[two] ?? [0, 0];
  if (a === c || a === d || b === c || b === d) {
    return false;
  }

  return segmentsMeet({ x: xs[a] ?? 0, y: ys[a] ?? 0 }, { x: xs[b] ?? 0, y: ys[b] ?? 0 }, { x: xs[c] ?? 0, y: ys[c] ?? 0 }, { x: xs[d] ?? 0, y: ys[d] ?? 0 });
}

function lengthOf(placement: Placement, edge: number): number {
  const { ends, xs, ys } = placement;
  const [a, b] = ends[edge] ?? [0, 0];

  return Math.hypot((xs[a] ?? 0) - (xs[b] ?? 0), (ys[a] ?? 0) - (ys[b] ?? 0));
}

/* How far node `index` sits from the centroid of its neighbours, which is nothing at the centroid itself. */
function offCentre(placement: Placement, index: number): number {
  const around = placement.adjacent[index] ?? [];
  if (around.length === 0) {
    return 0;
  }
  const { xs, ys } = placement;
  const mean = (values: Float64Array): number => around.reduce((sum, other) => sum + (values[other] ?? 0), 0) / around.length;

  return Math.hypot((xs[index] ?? 0) - mean(xs), (ys[index] ?? 0) - mean(ys));
}

/* The centring part of a partial cost: `placement.work.centring` times how far each node an edge in `touched` ends at sits from the centroid of its neighbours. These are exactly the nodes whose distance a move of the touched edges' nodes changes, and the set is the same before and after the move. */
function centringOf(placement: Placement, touched: readonly number[]): number {
  if (placement.work.centring === 0) {
    return 0;
  }
  const nodes = new Set(touched.flatMap((edge) => placement.ends[edge] ?? []));
  let total = 0;
  for (const node of nodes) {
    total += offCentre(placement, node);
  }

  return total * placement.work.centring;
}

/* Whether pair (edge, other) is one the partial cost of `touched` counts: every pair with an untouched edge, and each pair of touched edges once. */
function counted(inside: ReadonlySet<number>, edge: number, other: number): boolean {
  return other !== edge && (!inside.has(other) || other > edge);
}

/* The part of the straight-line cost that depends on the given edges, read from `meets`: their crossings with every edge, each pair counted once, and their length. */
function standingCost(placement: Placement, touched: readonly number[]): StraightCost {
  const { meets } = placement;
  const count = placement.ends.length;
  const inside = new Set(touched);
  let crossings = 0;
  let length = 0;
  for (const edge of touched) {
    length += lengthOf(placement, edge);
    for (let other = 0; other < count; other += 1) {
      if (counted(inside, edge, other) && meets[edge * count + other] === 1) {
        crossings += 1;
      }
    }
  }

  return { crossings, length: length + centringOf(placement, touched) };
}

/* The same partial cost as `standingCost`, recomputed with `crosses` for the placement as it now is, each touched edge's row kept in `trial` in touched order. Stops early, returning undefined, once the crossings pass `bound`, since such a placement cannot be better than one with `bound` crossings. */
function trialCost(placement: Placement, touched: readonly number[], bound: number): StraightCost | undefined {
  const { trial } = placement;
  const count = placement.ends.length;
  const inside = new Set(touched);
  let crossings = 0;
  let length = 0;
  for (const [row, edge] of touched.entries()) {
    length += lengthOf(placement, edge);
    for (let other = 0; other < count; other += 1) {
      const meet = other !== edge && crosses(placement, edge, other) ? 1 : 0;
      trial[row * count + other] = meet;
      if (meet === 1 && counted(inside, edge, other)) {
        crossings += 1;
        if (crossings > bound) {
          return undefined;
        }
      }
    }
  }

  return { crossings, length: length + centringOf(placement, touched) };
}

/* Writes a kept trial's rows into `meets`, both ways round, so it describes the placement as it now is. */
function keepTrial(placement: Placement, touched: readonly number[]): void {
  const { meets, trial } = placement;
  const count = placement.ends.length;
  for (const [row, edge] of touched.entries()) {
    for (let other = 0; other < count; other += 1) {
      const meet = trial[row * count + other] ?? 0;
      meets[edge * count + other] = meet;
      meets[other * count + edge] = meet;
    }
  }
}

function hitsSubgraph(placement: Placement, edgeIndex: number, sgIndex: number): 0 | 1 {
  const { edgeAllowedSubgraphs, ends, sxs, sys, subgraphs, xs, ys } = placement;
  if (edgeAllowedSubgraphs[edgeIndex]?.[sgIndex] === 1) {
    return 0;
  }
  const [a, b] = ends[edgeIndex] ?? [0, 0];
  const sg = subgraphs[sgIndex];
  if (sg === undefined) {
    return 0;
  }

  return segmentHitsRect(
    { x: xs[a] ?? 0, y: ys[a] ?? 0 },
    { x: xs[b] ?? 0, y: ys[b] ?? 0 },
    boxOf({ height: sg.height, width: sg.width, x: sxs[sgIndex] ?? sg.x, y: sys[sgIndex] ?? sg.y }),
  )
    ? 1
    : 0;
}

function subgraphHitDelta(placement: Placement, touched: readonly number[], movedSubgraphs: readonly number[]): number {
  const sgCount = placement.subgraphs.length;
  if (sgCount === 0) {
    return 0;
  }
  const { ends, subgraphHits } = placement;
  const touchedSet = new Set(touched);
  let delta = 0;
  for (const edgeIndex of touched) {
    for (let sgIndex = 0; sgIndex < sgCount; sgIndex += 1) {
      delta += hitsSubgraph(placement, edgeIndex, sgIndex) - (subgraphHits[edgeIndex * sgCount + sgIndex] ?? 0);
    }
  }
  for (const sgIndex of movedSubgraphs) {
    for (let edgeIndex = 0; edgeIndex < ends.length; edgeIndex += 1) {
      if (!touchedSet.has(edgeIndex)) {
        delta += hitsSubgraph(placement, edgeIndex, sgIndex) - (subgraphHits[edgeIndex * sgCount + sgIndex] ?? 0);
      }
    }
  }

  return delta;
}

function commitSubgraphHits(placement: Placement, touched: readonly number[], movedSubgraphs: readonly number[]): void {
  const sgCount = placement.subgraphs.length;
  if (sgCount === 0) {
    return;
  }
  const { ends, subgraphHits } = placement;
  for (const edgeIndex of touched) {
    for (let sgIndex = 0; sgIndex < sgCount; sgIndex += 1) {
      subgraphHits[edgeIndex * sgCount + sgIndex] = hitsSubgraph(placement, edgeIndex, sgIndex);
    }
  }
  for (const sgIndex of movedSubgraphs) {
    for (let edgeIndex = 0; edgeIndex < ends.length; edgeIndex += 1) {
      subgraphHits[edgeIndex * sgCount + sgIndex] = hitsSubgraph(placement, edgeIndex, sgIndex);
    }
  }
}

/* Whether the placement as it now is, compared on the touched edges, is better than `before`; when it is, `meets` and `subgraphHits` are brought up to date. */
function improves(placement: Placement, touched: readonly number[], before: StraightCost, movedSubgraphs: readonly number[] = []): boolean {
  const { work } = placement;
  work.touched += touched.length;
  const after = trialCost(placement, touched, before.crossings);
  if (after === undefined || after.crossings > before.crossings) {
    return false;
  }
  if (after.crossings === before.crossings) {
    const hitDelta = subgraphHitDelta(placement, touched, movedSubgraphs);
    if (hitDelta > 0 || (hitDelta === 0 && after.length >= before.length - EPSILON)) {
      return false;
    }
  }
  keepTrial(placement, touched);
  commitSubgraphHits(placement, touched, movedSubgraphs);

  return true;
}

/** The straight-line cost of a whole placement, computed afresh with `crosses`. */
function totalCost(placement: Placement): StraightCost {
  const count = placement.ends.length;
  let crossings = 0;
  let length = 0;
  for (let edge = 0; edge < count; edge += 1) {
    length += lengthOf(placement, edge);
    for (let other = edge + 1; other < count; other += 1) {
      if (crosses(placement, edge, other)) {
        crossings += 1;
      }
    }
  }

  return { crossings, length };
}

/* Fills `meets` for the placement as it stands. */
function fillMeets(placement: Placement): void {
  const { meets } = placement;
  const count = placement.ends.length;
  for (let edge = 0; edge < count; edge += 1) {
    for (let other = edge + 1; other < count; other += 1) {
      const meet = crosses(placement, edge, other) ? 1 : 0;
      meets[edge * count + other] = meet;
      meets[other * count + edge] = meet;
    }
  }
}

/* Whether node `index` at (x, y) keeps the gap from every node other than those in `ignore`. */
function clear(placement: Placement, index: number, at: { readonly x: number; readonly y: number }, ignore: ReadonlySet<number>): boolean {
  const { gap, nodes, xs, ys } = placement;
  const self = nodes[index];
  if (self === undefined) {
    throw new Error(`no node ${String(index)}`);
  }

  return nodes.every((other, at2) => at2 === index || ignore.has(at2) || Math.abs(at.x - (xs[at2] ?? 0)) >= (self.width + other.width) / HALF + gap || Math.abs(at.y - (ys[at2] ?? 0)) >= (self.height + other.height) / HALF + gap);
}

function touchedBy(placement: Placement, indices: readonly number[]): number[] {
  return [...new Set(indices.flatMap((index) => placement.incident[index] ?? []))].sort((a, b) => a - b);
}

/* Moves node `index` to (x, y) when that lowers the straight-line cost; returns whether it moved. */
function tryMove(placement: Placement, index: number, to: { readonly x: number; readonly y: number }): boolean {
  if (!clear(placement, index, to, new Set())) {
    return false;
  }
  const { xs, ys } = placement;
  const touched = touchedBy(placement, [index]);
  const before = standingCost(placement, touched);
  const from = { x: xs[index] ?? 0, y: ys[index] ?? 0 };
  xs[index] = to.x;
  ys[index] = to.y;
  if (improves(placement, touched, before)) {
    return true;
  }
  xs[index] = from.x;
  ys[index] = from.y;

  return false;
}

/* Swaps the places of nodes `one` and `two` when both fit and that lowers the straight-line cost; returns whether they swapped. */
function trySwap(placement: Placement, one: number, two: number): boolean {
  const { xs, ys } = placement;
  const first = { x: xs[one] ?? 0, y: ys[one] ?? 0 };
  const second = { x: xs[two] ?? 0, y: ys[two] ?? 0 };
  const pair = new Set([one, two]);
  if (!clear(placement, one, second, pair) || !clear(placement, two, first, pair)) {
    return false;
  }
  const touched = touchedBy(placement, [one, two]);
  const before = standingCost(placement, touched);
  xs[one] = second.x;
  ys[one] = second.y;
  xs[two] = first.x;
  ys[two] = first.y;
  if (improves(placement, touched, before)) {
    return true;
  }
  xs[one] = first.x;
  ys[one] = first.y;
  xs[two] = second.x;
  ys[two] = second.y;

  return false;
}

const snapCentre = (value: number, span: number): number => Math.round((value - span / HALF) / GRID_PITCH) * GRID_PITCH + span / HALF;

/* The grid-snapped centre of the neighbours of node `index`, where its edges would be shortest and most even, or undefined when it has none. */
function centroidOf(placement: Placement, index: number): { readonly x: number; readonly y: number } | undefined {
  const node = placement.nodes[index];
  const around = placement.adjacent[index] ?? [];
  if (node === undefined || around.length === 0 || placement.work.centring === 0) {
    return undefined;
  }
  const mean = (values: Float64Array): number => around.reduce((sum, other) => sum + (values[other] ?? 0), 0) / around.length;

  return { x: snapCentre(mean(placement.xs), node.width), y: snapCentre(mean(placement.ys), node.height) };
}

/* Tries every step in `REFINE_REACH` in each of eight directions for one node, keeping each that helps; returns how many it kept. */
function stepNode(placement: Placement, index: number): number {
  const centre = centroidOf(placement, index);
  let moved = centre !== undefined && tryMove(placement, index, centre) ? 1 : 0;
  for (const reach of REFINE_REACH) {
    for (const [dx, dy] of DIRECTIONS) {
      if (tryMove(placement, index, { x: (placement.xs[index] ?? 0) + dx * reach * GRID_PITCH, y: (placement.ys[index] ?? 0) + dy * reach * GRID_PITCH })) {
        moved += 1;
      }
    }
  }

  return moved;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function allowedSubgraphsByEdge(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[], ends: readonly (readonly [number, number])[]): readonly Uint8Array[] {
  if (subgraphs.length === 0) {
    return [];
  }
  const byId = new Map(subgraphs.map((sg, index) => [sg.id, index] as const));
  const chainOf = (sgIndex: number | undefined): readonly number[] => {
    const chain: number[] = [];
    let current = sgIndex;
    while (current !== undefined && chain.length < subgraphs.length) {
      chain.push(current);
      const parentId = subgraphs[current]?.parent;
      current = parentId === undefined ? undefined : byId.get(parentId);
    }

    return chain;
  };
  const nodeIndex = new Map(nodes.map((node, index) => [node.id, index] as const));
  const nodeAncestors: number[][] = nodes.map(() => []);
  const mergedOfNode = new Int32Array(nodes.length).fill(-1);
  subgraphs.forEach((sg, index) => {
    const chain = chainOf(index);
    for (const nodeId of sg.nodes) {
      const ni = nodeIndex.get(nodeId);
      if (ni !== undefined) {
        nodeAncestors[ni] = [...chain];
      }
    }
    if (sg.node !== undefined) {
      const ni = nodeIndex.get(sg.node);
      if (ni !== undefined) {
        mergedOfNode[ni] = index;
        nodeAncestors[ni] = [...chainOf(sg.parent === undefined ? undefined : byId.get(sg.parent))];
      }
    }
  });

  return ends.map(([a, b]) => {
    const mask = new Uint8Array(subgraphs.length);
    for (const si of nodeAncestors[a] ?? []) {
      mask[si] = 1;
    }
    for (const si of nodeAncestors[b] ?? []) {
      mask[si] = 1;
    }
    const mergedA = mergedOfNode[a] ?? -1;
    if (mergedA >= 0) {
      mask[mergedA] = 1;
    }
    const mergedB = mergedOfNode[b] ?? -1;
    if (mergedB >= 0) {
      mask[mergedB] = 1;
    }

    return mask;
  });
}

function fillSubgraphHits(placement: Placement): void {
  const sgCount = placement.subgraphs.length;
  if (sgCount === 0) {
    return;
  }
  const { ends, subgraphHits } = placement;
  for (let edgeIndex = 0; edgeIndex < ends.length; edgeIndex += 1) {
    for (let sgIndex = 0; sgIndex < sgCount; sgIndex += 1) {
      subgraphHits[edgeIndex * sgCount + sgIndex] = hitsSubgraph(placement, edgeIndex, sgIndex);
    }
  }
}

/* Steps and swaps every node with an edge, in id order, until a round changes nothing or `REFINE_ROUNDS` have run. */
function refinePlain(placement: Placement, order: readonly number[]): { readonly moves: number; readonly rounds: number } {
  let moves = 0;
  let rounds = 0;
  for (let changed = true; changed && rounds < REFINE_ROUNDS; rounds += 1) {
    changed = false;
    for (const [rank, index] of order.entries()) {
      if ((placement.incident[index] ?? []).length === 0) {
        continue;
      }
      const moved = stepNode(placement, index) + order.slice(rank + 1).filter((other) => trySwap(placement, index, other)).length;
      moves += moved;
      changed ||= moved > 0;
    }
  }

  return { moves, rounds };
}

/**
 * Refines a placement on the routing grid by local search: in rounds, each node in id order tries every step in `REFINE_REACH` in each of eight directions and then a swap with every later node, keeping a change only when it strictly lowers the straight-line crossings, then straight-line non-ancestor subgraph cuts (for compound graphs), then shortens the lines. When subgraphs are given, preserves containment, header clearance and sibling gaps while also rigidly stepping top-level subgraphs, mirroring subgraphs and moving or swapping direct children inside each subgraph. Every kept change lowers the cost, so the search ends; it stops after a round with no change or after `REFINE_ROUNDS`.
 * @param nodes - The nodes, each with its box centre and size.
 * @param edges - The edges, each joining two of the nodes.
 * @param gap - The least space to keep between two boxes on the axis that separates them.
 * @param subgraphs - Placed nested subgraphs, if any.
 * @returns The refined nodes and subgraphs, snapped to the grid, in input order, with the cost before and after.
 * @throws Error - when an edge names a node that is not in `nodes`.
 */
export function refineLayout(nodes: readonly RouteNode[], edges: readonly RouteEdge[], gap: number, subgraphs: readonly RouteSubgraph[] = []): Refined {
  const order = nodes.map((_, index) => index).sort((a, b) => byCodeUnit(nodes[a]?.id ?? '', nodes[b]?.id ?? ''));
  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const orderedEdges = subgraphs.length === 0 ? edges : [...edges].sort((a, b) => byCodeUnit(`${a.from}>${a.to}`, `${b.from}>${b.to}`));
  const ends = orderedEdges.map((edge): readonly [number, number] => {
    const a = indexOf.get(edge.from);
    const b = indexOf.get(edge.to);
    if (a === undefined || b === undefined) {
      throw new Error(`the edge ${edge.from}>${edge.to} names a node that is not in the graph`);
    }

    return [a, b];
  });
  const incident = nodes.map((_, index) => ends.flatMap(([a, b], edge) => (a === index || b === index ? [edge] : [])));
  const most = Math.max(0, ...incident.map((around) => around.length));
  const edgeAllowedSubgraphs = allowedSubgraphsByEdge(nodes, subgraphs, ends);
  const sxs = Float64Array.from(subgraphs, (subgraph) => snapCentre(subgraph.x, subgraph.width));
  const sys = Float64Array.from(subgraphs, (subgraph) => snapCentre(subgraph.y, subgraph.height));
  const hitBytes = ends.length * subgraphs.length;
  const placement: Placement = {
    adjacent: incident.map((around, index) => around.map((edge) => { const [a, b] = ends[edge] ?? [index, index];

 return a === index ? b : a; })),
    edgeAllowedSubgraphs,
    ends,
    gap,
    incident,
    meets: new Uint8Array(ends.length * ends.length),
    nodes,
    subgraphHits: new Uint8Array(hitBytes),
    subgraphs,
    sxs,
    sys,
    trial: new Uint8Array(subgraphs.length === 0 ? HALF * most * ends.length : ends.length * ends.length),
    work: { centring: 0, tests: 0, touched: 0 },
    xs: Float64Array.from(nodes, (node) => snapCentre(node.x, node.width)),
    ys: Float64Array.from(nodes, (node) => snapCentre(node.y, node.height)),
  };
  const before = totalCost(placement);
  fillMeets(placement);
  fillSubgraphHits(placement);
  let moves = 0;
  let rounds = 0;
  let refinedSubgraphs: readonly RouteSubgraph[] = [];
  /* The search runs twice: first for crossings and plain length, so the centring of the polish pass cannot lead it into a worse local optimum of crossings, then for the centring of nodes on the centroid of their neighbours as well as length, keeping only moves that lose no crossing. */
  for (const centring of [0, CENTRING_WEIGHT]) {
    placement.work.centring = centring;
    if (subgraphs.length === 0) {
      const plain = refinePlain(placement, order);
      moves += plain.moves;
      rounds += plain.rounds;
    } else {
      const refined = refineCompound(
        { gap, incident, nodes, sxs, sys, xs: placement.xs, ys: placement.ys },
        refinedSubgraphs.length === 0 ? subgraphs : refinedSubgraphs,
        {
          centroidOf: (index) => centroidOf(placement, index),
          directions: DIRECTIONS,
          improves: (touched, beforeCost, movedSubgraphs) => improves(placement, touched, beforeCost, movedSubgraphs),
          reaches: REFINE_REACH,
          rounds: REFINE_ROUNDS,
          standingCost: (touched) => standingCost(placement, touched),
          touchedBy: (indices) => touchedBy(placement, indices),
        },
      );
      moves += refined.moves;
      rounds += refined.rounds;
      refinedSubgraphs = refined.subgraphs;
    }
  }
  placement.work.centring = 0;

  const after = totalCost(placement);

  return {
    after,
    before,
    moves,
    nodes: nodes.map((node, index) => ({ ...node, x: placement.xs[index] ?? node.x, y: placement.ys[index] ?? node.y })),
    rounds,
    subgraphs: refinedSubgraphs,
    tests: placement.work.tests,
    touched: placement.work.touched,
  };
}

/** One candidate placement: nodes and optional subgraphs laid out with at least `gap` between sibling boxes. */
export interface LayoutCandidate {
  readonly gap: number;
  readonly nodes: readonly RouteNode[];
  readonly subgraphs?: readonly RouteSubgraph[];
}

/** A drawing to make: the edges and the candidate placements to choose among. */
export interface RouteProblem {
  readonly candidates: readonly LayoutCandidate[];
  readonly edges: readonly RouteEdge[];
}

/** What the layout stage did: how many candidates it refined, the gap of the one it kept, and that one's straight-line cost before and after refinement. */
export interface LayoutStats {
  readonly after: StraightCost;
  readonly before: StraightCost;
  readonly candidates: number;
  readonly gap: number;
  readonly moves: number;
  readonly rounds: number;
}

/** A routed drawing and the layout stage behind it. */
export interface PlacedRoute extends RouteResult {
  readonly layout: LayoutStats;
}

/** The two stages that a disk store can checkpoint independently. */
export interface RouteStages {
  readonly refine: typeof refineLayout;
  readonly route: typeof routeGraph;
}

/**
 * Refines every candidate placement, keeps the one with the fewest straight-line crossings, then the least straight-line length (the earlier candidate on a tie), and routes it.
 * @param problem - The edges and the candidate placements.
 * @param stages - Checkpointed stages when running through a store.
 * @returns The routed drawing on the kept placement, with the layout stage's statistics.
 * @throws Error - when there is no candidate, and as `refineLayout` and `routeGraph` do.
 */
export function placeAndRoute(problem: RouteProblem, stages: RouteStages = { refine: refineLayout, route: routeGraph }): PlacedRoute {
  let kept: { readonly gap: number; readonly refined: Refined } | undefined;
  for (const candidate of problem.candidates) {
    const refined = stages.refine(candidate.nodes, problem.edges, candidate.gap, candidate.subgraphs);
    if (kept === undefined || better(refined.after, kept.refined.after)) {
      kept = { gap: candidate.gap, refined };
    }
  }
  if (kept === undefined) {
    throw new Error('a drawing needs at least one candidate placement');
  }
  const { after, before, moves, nodes, rounds, subgraphs } = kept.refined;

  return { ...stages.route(nodes, problem.edges, subgraphs), layout: { after, before, candidates: problem.candidates.length, gap: kept.gap, moves, rounds } };
}

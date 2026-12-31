import { buildGrid, directionOf, GRID_PITCH, NONE, Occupancy, turn } from './graph-route-grid';
import { orderSiblings } from './graph-route-order';
import { bundleRoutes } from './graph-route-bundle';
import { snap, snapSubgraph } from './graph-route-snap';
import type { Grid } from './graph-route-grid';
import { BEND_PENALTY, makeScratch, search } from './graph-route-search';
import { maskDirty, pathMask, TileMask } from './graph-route-mask';
import type { Cost, Path, Scratch, Search, SearchWeights } from './graph-route-search';
import { boxOf, checkRoutes, checkSharedGrid, checkSubgraphs, countCrossings, edgeKey, octileDistance, pairKey, polylineLength, simplify } from './graph-route-check';
import type { RouteEdge, RouteNode, RouteSubgraph, RoutedEdge } from './graph-route-check';
import type { Point, Rect } from './routing';

/* Octilinear channel routing on a grid. Every edge is a path on an octilinear grid (horizontal, vertical and diagonal grid edges) whose spacing is wide enough that adjacent grid lines are tracks at the track clearance, so separating parallel edges into tracks is the same as giving each grid vertex to one edge. Node boxes are snapped to the grid, every vertex in or on a box belongs to that node, and an edge may use only its own ends' boundary vertices (as ports) and vertices no node owns. Two edges may share a vertex only where both pass straight through it on different lines, which is a crossing; two diagonals of one grid cell also cross.

Every bend turns through one octant, 45 degrees, and no more: the search state is a vertex and the direction the path arrived in, and from it the search generates only the step straight on and the two steps one octant either side, so a sharper turn, a reversal included, is never generated and the path turns further only through two or more bends with at least one grid step, `MIN_BEND_SPACING` or more, between them. A port is a boundary vertex other than a corner, and an edge leaves and enters it straight out perpendicular to its side, never slanted or along the side, so no edge runs along a side or meets a box at a corner. No diagonal step passes a corner of any box, so every edge keeps `NODE_CLEARANCE` from every box but where it leaves or enters its own ends.

Routing runs in one pass over free ports on the shared grid. Each edge is found by an A* search within its detour bound, scoring length plus `CROSSING_WEIGHT` per crossing with the edges already routed, then total turning. The edges are routed in the heuristic order (or every order at or below `EXHAUSTIVE_EDGE_LIMIT` edges), displacing and requeueing routes where an edge has no free path; then single routes, pairs of crossing routes or adjacent non-crossing blockers of crossing routes, and cleanup single routes are ripped up and rerouted, each change kept only when it strictly lowers (crossings, length, turning).

Once the routes are known, equally sized siblings may trade places if rerouting their edges saves crossings, length or turns without increasing the others. Parallel runs are then brought together where the cost stays the same.

Guaranteed: every returned edge passes `checkRoutes` and `checkSharedGrid` (no edge meets a node it does not end at or comes within `NODE_CLEARANCE` of one, segments are octilinear on the shared grid, every bend turns through 45 degrees, non-crossing edges keep `TRACK_CLEARANCE`, every end leaves and enters its side perpendicular to it, at a port that is not a corner), no two ends share a port, and no edge is longer than `detourBound`, or the router throws; an edge alone is a cheapest octilinear path; the improvement passes never make their starting drawing worse; the same input gives the same output. Heuristic: the crossings and length reached, which are a local minimum under single and pair rerouting, not a proven global one. Pure. */

/** Bumped whenever a change to the router can change its output, so a memoised result from an older router is never reused. */
export const ROUTER_VERSION = 16;

/* Decimal places kept of a route point, so a long fraction cannot be mistaken for something else in the page's text. */
const POINT_DECIMALS = 1e8;
const trimmed = (point: Point): Point => ({ x: Math.round(point.x * POINT_DECIMALS) / POINT_DECIMALS, y: Math.round(point.y * POINT_DECIMALS) / POINT_DECIMALS });

/** How many rounds each rip-up-and-reroute pass (single routes, then pairs of crossing routes) runs at most; each also stops after a round that improves nothing. */
export const MAX_REROUTE_ROUNDS = 1;

/** What one crossing costs in the search, in grid steps: an edge takes a detour of up to this many steps to avoid a crossing, and no longer. Going all the way round a site box costs its perimeter, 28 steps, and the weight leaves room beyond that for the tracks on each side, so an edge will go round a node, or along a parallel channel, rather than cross one more edge; a larger weight buys few further crossings for much more length. */
export const CROSSING_WEIGHT = 48;

/** How many times its unobstructed octilinear distance an edge may grow to avoid crossings. With `DETOUR_ALLOWANCE`, and the way round any group between the ends where the caller passes the groups, it makes `detourBound`, which every search keeps to, forced searches included, so the per-crossing allowance cannot stack into a detour across the drawing. */
export const MAX_DETOUR_RATIO = 2;

/** Grid steps every edge may add beyond `MAX_DETOUR_RATIO` times its distance: one `CROSSING_WEIGHT`, so even an edge between adjacent boxes may go round one node to avoid a crossing. */
export const DETOUR_ALLOWANCE = 48;

/** What taking a vertex another route holds costs in a forced search, in grid steps: more than any detour round a node, so a forced path displaces routes only where going round is far longer. */
export const CONFLICT_WEIGHT = 64;

/** What each earlier displacement at a vertex adds to the next conflict there, in grid steps: the history cost of negotiated congestion (PathFinder, McMurchie and Ebeling 1995), which breaks cycles of edges displacing each other. */
export const HISTORY_WEIGHT = 8;

/** How many times, on average per edge, one route may displace another before the router gives up: a cap that ends a cycle of edges displacing each other, set well above the displacements a solvable drawing needs. */
export const MAX_DISPLACEMENTS_PER_EDGE = 8;

/** At or below this many edges the router tries every routing order, so the result is the best over all orders rather than over the one heuristic order. Trying every order multiplies the search by the factorial of the edge count, and on generated graphs of one edge more the heuristic order with rerouting already draws what the best of every order draws, so the limit stops where the search would grow by that factor again for no better drawing. */
export const EXHAUSTIVE_EDGE_LIMIT = 5;

/** The router's work and the quality of what it produced. */
export interface RouteStats {
  /** Search states taken off the A* queue, over every search the router ran. */
  readonly expanded: number;
  /** Rip-up-and-reroute rounds run, single and pair passes together. */
  readonly rounds: number;
  /** Edge pairs crossing in the result, counted by `countCrossings`. */
  readonly crossings: number;
  /** Total length of every route. */
  readonly length: number;
  /** The routing orders tried, which stops trying orders once one reaches a cost no order can beat. */
  readonly orders: number;
}

/** What `routeGraph` returns: every node moved onto the grid, every edge routed in the same order it was given, and the area the drawing covers. */
export interface RouteResult {
  readonly nodes: readonly RouteNode[];
  readonly edges: readonly RoutedEdge[];
  readonly bounds: Rect;
  readonly stats: RouteStats;
  readonly subgraphs: readonly RouteSubgraph[];
}

const EPSILON = 1e-9;
const LENGTH_EPSILON = 1e-6;
const ROUTE_WEIGHTS: SearchWeights = {
  conflict: CONFLICT_WEIGHT,
  crossing: CROSSING_WEIGHT,
  history: HISTORY_WEIGHT,
};
const ROUTE_CONSTS = {
  detourAllowance: DETOUR_ALLOWANCE,
  detourRatio: MAX_DETOUR_RATIO,
  displacementCap: MAX_DISPLACEMENTS_PER_EDGE,
  none: NONE,
  pitch: GRID_PITCH,
  rerouteRounds: MAX_REROUTE_ROUNDS,
};

/* The order results are judged in: crossings, then length plus `BEND_PENALTY` per unit of turning (with a tolerance, since length sums unit and sqrt 2 steps), then turning. */
function compareResult(a: Cost, b: Cost): number {
  if (a.crossings !== b.crossings) {
    return a.crossings - b.crossings;
  }
  const difference = a.length + BEND_PENALTY * a.turning - (b.length + BEND_PENALTY * b.turning);
  if (Math.abs(difference) > EPSILON) {
    return difference;
  }

  return a.turning - b.turning;
}

/* The cost of a walk against the routes in the occupancy. */
function pathOf(grid: Grid, occupancy: Occupancy, vertices: readonly number[]): Path {
  const { none } = ROUTE_CONSTS;
  const { conflict: conflictCost } = ROUTE_WEIGHTS;
  const { vx, vy } = grid;
  let length = 0;
  let turning = 0;
  let heading = none;
  vertices.slice(1).forEach((vertex, index) => {
    const prev = vertices[index] ?? vertex;
    const direction = directionOf(grid, prev, vertex);
    length += Math.hypot((vx[vertex] ?? 0) - (vx[prev] ?? 0), (vy[vertex] ?? 0) - (vy[prev] ?? 0));
    turning += heading === none ? 0 : turn(heading, direction);
    heading = direction;
  });

  return { conflicts: occupancy.conflictsOf(vertices).vertices.length * conflictCost, crossings: occupancy.crossingsOf(vertices), length, turning, vertices };
}

/* The shortest octilinear distance between two boxes with nothing in the way, in grid steps: no route between them is shorter. */
function boxGap(a: Rect, b: Rect): number {
  return octileDistance({ x: Math.max(0, a.left - b.right, b.left - a.right), y: 0 }, { x: 0, y: Math.max(0, a.top - b.bottom, b.top - a.bottom) });
}

const transposed = ({ bottom, left, right, top }: Rect): Rect => ({ bottom: right, left: top, right: bottom, top: left });

/* Whether a wall lies between two boxes, `above` the upper one, and covers both from side to side. A route passes the end of any other wall on its way across, which costs less than `MAX_DETOUR_RATIO` allows. */
function divides(above: Rect, below: Rect, wall: Rect): boolean {
  return above.bottom <= wall.top && below.top >= wall.bottom && wall.left <= Math.min(above.left, below.left) && wall.right >= Math.max(above.right, below.right);
}

const holds = (outer: Rect, inner: Rect): boolean => outer.left <= inner.left && outer.right >= inner.right && outer.top <= inner.top && outer.bottom >= inner.bottom;

/* How much longer the way past every wall between two boxes is than the straight way, zero with no wall between them. The route passes one end of each in turn from the top down, and the shortest choice of ends sets the length, since the near ends of two walls may be on opposite sides. A group inside another is already behind the outer one. Walls level with each other in part cannot both cover the boxes, as groups do not overlap. */
function wayRound(a: Rect, b: Rect, groups: readonly Rect[]): number {
  const [above, below] = a.top < b.top ? [a, b] : [b, a];
  const between = groups.filter((group) => divides(above, below, group));
  const walls = between.filter((wall) => !between.some((other) => other !== wall && holds(other, wall))).sort((one, two) => one.top - two.top);
  let ends = [{ at: above, length: 0 }];
  for (const { bottom, left, right, top } of walls) {
    ends = [left, right].map((x) => ({
      at: { bottom, left: x, right: x, top: bottom },
      length: Math.min(...ends.map(({ at, length }) => length + boxGap(at, { bottom: top, left: x, right: x, top }))) + bottom - top,
    }));
  }

  return Math.min(...ends.map(({ at, length }) => length + boxGap(at, below))) - boxGap(a, b);
}

/**
 * The longest route an edge between two nodes may take: `MAX_DETOUR_RATIO` times the shortest octilinear distance between their boxes plus `DETOUR_ALLOWANCE` grid steps, and whatever going round the groups that lie across the way between them adds. No routed edge is longer. `routeGraph` allows nothing for groups, and throws when an edge cannot be routed within the rest.
 * @param a - One end, on the grid.
 * @param b - The other end, on the grid.
 * @param groups - The group boxes in the drawing. Those round either end are no obstacle to it.
 * @returns The bound, in the nodes' units.
 */
export function detourBound(a: RouteNode, b: RouteNode, groups: readonly RouteSubgraph[] = []): number {
  const { detourAllowance, detourRatio, pitch } = ROUTE_CONSTS;
  const from = boxOf(a);
  const to = boxOf(b);
  const walls = groups.map((group) => boxOf(group));
  const extra = Math.max(wayRound(from, to, walls), wayRound(transposed(from), transposed(to), walls.map(transposed)));

  return detourRatio * boxGap(from, to) + detourAllowance * pitch + extra;
}

function nodeGap(grid: Grid, from: number, to: number): number {
  const a = grid.boxes[from];
  const b = grid.boxes[to];
  if (a === undefined || b === undefined) {
    throw new Error(`no box for node ${String(a === undefined ? from : to)}`);
  }

  return boxGap(a, b);
}

/* `detourBound` in grid steps, for two nodes' boxes on the grid. */
function detourLimit(grid: Grid, from: number, to: number): number {
  const { detourAllowance, detourRatio } = ROUTE_CONSTS;

  return detourRatio * nodeGap(grid, from, to) + detourAllowance;
}

/* A path for a job within its detour limit that displaces no route, or undefined. */
function freeSearch(find: typeof search, base: Omit<Search, 'force' | 'limit' | 'weights'>): Path | undefined {
  return find({ ...base, force: false, limit: detourLimit(base.grid, base.from, base.to), weights: ROUTE_WEIGHTS });
}

/* An edge to route and the indices of its two nodes. */
interface Job {
  readonly edge: RouteEdge;
  readonly from: number;
  readonly to: number;
}

/* What every pass over the jobs shares: the grid, the jobs, the search arrays and the running count of states expanded. */
interface Context {
  readonly find: typeof search;
  readonly counter: { expanded: number };
  readonly grid: Grid;
  readonly history: Int32Array;
  readonly jobs: readonly Job[];
  readonly scratch: Scratch;
}

interface Routed {
  readonly occupancy: Occupancy;
  readonly paths: readonly Path[];
}

function totals(paths: readonly Path[]): Cost {
  return { conflicts: 0, crossings: paths.reduce((sum, path) => sum + path.crossings, 0), length: paths.reduce((sum, path) => sum + path.length, 0), turning: paths.reduce((sum, path) => sum + path.turning, 0) };
}

/* Routes the jobs one after another in the given order, each crossing the ones before only cleanly. A job with no such path takes the path that displaces fewest routes (a forced search), the routes it displaces go back on the queue, and routing goes on; the queue empties unless the displacements pass the cap, so a drawing is found whenever nodes alone leave every edge a path. */
function sequential(context: Context, order: readonly number[]): Routed {
  const { displacementCap } = ROUTE_CONSTS;
  const { counter, grid, history, jobs, scratch } = context;
  const occupancy = new Occupancy(grid);
  const paths: (Path | undefined)[] = jobs.map(() => undefined);
  const queue = [...order];
  let displaced = 0;
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const job = jobs[next];
    if (job === undefined) {
      throw new Error(`the routing order names job ${String(next)}, which does not exist`);
    }
    const path = freeSearch(context.find, { counter, from: job.from, grid, history, occupancy, scratch, to: job.to }) ?? search({ counter, force: true, from: job.from, grid, history, limit: detourLimit(grid, job.from, job.to), occupancy, scratch, to: job.to, weights: ROUTE_WEIGHTS });
    if (path === undefined) {
      throw new Error(`no octilinear route keeps its clearance for the edge ${edgeKey(job.edge)} within its detour bound of ${String(detourLimit(grid, job.from, job.to))} grid steps: even displacing every other edge, no path joins its nodes`);
    }
    const conflicts = occupancy.conflictsOf(path.vertices);
    for (const vertex of conflicts.vertices) {
      history[vertex] = (history[vertex] ?? 0) + 1;
    }
    for (const victim of conflicts.routes) {
      const held = paths[victim];
      if (held !== undefined) {
        occupancy.occupy(held.vertices, victim, -1);
        paths[victim] = undefined;
        queue.push(victim);
        displaced += 1;
      }
    }
    if (displaced > jobs.length * displacementCap) {
      throw new Error(`no octilinear routing keeps its clearance: edges kept displacing each other past ${String(displacementCap)} displacements per edge, the last for ${edgeKey(job.edge)}`);
    }
    const settled = pathOf(grid, occupancy, path.vertices);
    paths[next] = settled;
    occupancy.occupy(settled.vertices, next, 1);
  }

  return { occupancy, paths: paths.map((path, index) => {
    if (path === undefined) {
      throw new Error(`the edge ${edgeKey(jobs[index]?.edge ?? { from: '?', to: '?' })} was left unrouted`);
    }

    return path;
  }) };
}

/* Upper A* score bound for a path within `maxCrossings` and `maxLength` whose cheaper-crossing detours stay within `detourLimit`. */
function scoreBound(grid: Grid, job: Job, maxCrossings: number, maxLength: number): number {
  const { crossing: crossCost } = ROUTE_WEIGHTS;
  if (maxCrossings === 0) {
    return maxLength;
  }

  return Math.max(
    maxLength + crossCost * maxCrossings,
    detourLimit(grid, job.from, job.to) + crossCost * (maxCrossings - 1),
  );
}

interface ImproveState {
  readonly changes: TileMask[];
  readonly checkedAt: number[];
  readonly deps: (TileMask | undefined)[];
}

/* Rips up each route in turn and reroutes it against all the others, keeping the new route only when it is strictly better in (crossings, length, turning). Every kept change strictly lowers the totals in that order, so the loop never makes the drawing worse; it stops after a round with no change or at the round cap. */
function improve(context: Context, routed: Routed, state?: ImproveState): { readonly paths: readonly Path[]; readonly rounds: number } {
  const { rerouteRounds } = ROUTE_CONSTS;
  const { counter, grid, history, jobs, scratch } = context;
  const { occupancy } = routed;
  const paths = [...routed.paths];
  const shared = state ?? {
    changes: [],
    checkedAt: new Array<number>(jobs.length).fill(0),
    deps: Array.from({ length: jobs.length }),
  };
  const { changes, checkedAt, deps } = shared;
  let rounds = 0;
  for (let changed = true; changed && rounds < rerouteRounds; rounds += 1) {
    changed = false;
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index];
      const old = paths[index];
      if (job === undefined || old === undefined) {
        continue;
      }
      const dep = deps[index];
      if (dep !== undefined && !maskDirty(changes, checkedAt[index] ?? 0, dep)) {
        continue;
      }
      occupancy.occupy(old.vertices, index, -1);
      /* The old route's crossings against every other route as they stand now, since routes changed earlier in this round may have moved. */
      const current = { ...old, crossings: occupancy.crossingsOf(old.vertices) };
      const oldMask = pathMask(grid, old.vertices);
      if (current.crossings === 0 && current.turning === 0) {
        occupancy.occupy(old.vertices, index, 1);
        deps[index] = oldMask;
        checkedAt[index] = changes.length;
        continue;
      }
      const maxCrossings = current.crossings;
      const maxScore = current.length + ROUTE_WEIGHTS.crossing * current.crossings;
      const fresh = freeSearch(context.find, { counter, from: job.from, grid, history, maxCrossings, maxScore, occupancy, scratch, to: job.to });
      const depMask = oldMask.clone();
      depMask.add(scratch.mask);
      if (fresh?.conflicts === 0 && compareResult(fresh, current) < 0) {
        const newMask = pathMask(grid, fresh.vertices);
        paths[index] = fresh;
        occupancy.occupy(fresh.vertices, index, 1);
        changed = true;
        changes.push(oldMask, newMask);
        depMask.add(newMask);
      } else {
        occupancy.occupy(old.vertices, index, 1);
      }
      deps[index] = depMask;
      checkedAt[index] = changes.length;
    }
  }

  return { paths, rounds };
}

/* The routes a route crosses analytically on the shared 4-family grid. */
function crossingPartners(occupancy: Occupancy, index: number, vertices: readonly number[]): Set<number> {
  return new Set(occupancy.crossingRoutesOf(vertices, index));
}

/* Routes running nearby in local corridors, which can pinch a route round a bend. */
function adjacentPartners(occupancy: Occupancy, index: number, vertices: readonly number[]): Set<number> {
  return new Set(occupancy.adjacentRoutesOf(vertices, index));
}

/* Two routes and their summed cost. */
interface Pair {
  readonly a: Path;
  readonly b: Path;
  readonly cost: Cost;
}

function sumOf(a: Path, b: Path): Cost {
  return { conflicts: a.conflicts + b.conflicts, crossings: a.crossings + b.crossings, length: a.length + b.length, turning: a.turning + b.turning };
}

/* Result of rerouting a pair and the tile mask of cells its searches touched. */
interface PairAttempt {
  readonly mask: TileMask;
  readonly pair: Pair | undefined;
}

function sameVertices(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function isSingleClean(state: ImproveState, index: number): boolean {
  const dep = state.deps[index];

  return dep !== undefined && !maskDirty(state.changes, state.checkedAt[index] ?? 0, dep);
}

/* Two jobs' indices, their current routes, and their costs with both removed. */
interface HeldPair {
  readonly a: Path;
  readonly aloneA: Cost;
  readonly aloneB: Cost;
  readonly b: Path;
  readonly first: number;
  readonly second: number;
  readonly singleState: ImproveState;
}

/* Inputs to improvePair before computing both-removed standing costs. */
interface PairInputs {
  readonly a: Path;
  readonly b: Path;
  readonly first: number;
  readonly second: number;
  readonly singleState: ImproveState;
}

/* The better of rerouting jobs `held.first` then `held.second` and `held.second` then `held.first`, both taken out of the occupancy, strictly beating `standing` when possible, each new route crossing the others and the pair crossing each other once; undefined pair when neither order finds two free routes beating `standing`. Leaves the occupancy as it found it. */
function reroutePair(context: Context, occupancy: Occupancy, held: HeldPair, standing: Cost): PairAttempt {
  const { counter, grid, history, jobs, scratch } = context;
  const { a, aloneA, aloneB, b, first, second, singleState } = held;
  let best: Pair | undefined;
  let bound = standing;
  const mask = new TileMask();
  for (const [one, two] of [[first, second], [second, first]] as const) {
    const oneJob = jobs[one];
    const twoJob = jobs[two];
    if (oneJob === undefined || twoJob === undefined) {
      throw new Error(`no job ${String(oneJob === undefined ? one : two)}`);
    }
    const origOne = one === first ? a : b;
    const origTwo = two === first ? a : b;
    const aloneOne = one === first ? aloneA : aloneB;
    const oneGap = nodeGap(grid, oneJob.from, oneJob.to);
    const oneOptimal = aloneOne.crossings === 0 && origOne.turning === 0 && origOne.length <= oneGap + LENGTH_EPSILON;
    const leadScore = aloneOne.length + ROUTE_WEIGHTS.crossing * aloneOne.crossings;
    const leadMaxCross = Math.min(bound.crossings, Math.floor((leadScore - oneGap + LENGTH_EPSILON) / ROUTE_WEIGHTS.crossing));
    const leading = oneOptimal
      ? { conflicts: 0, crossings: 0, length: origOne.length, turning: 0, vertices: origOne.vertices }
      : freeSearch(context.find, {
          counter,
          from: oneJob.from,
          grid,
          history,
          maxCrossings: leadMaxCross,
          maxScore: leadScore,
          occupancy,
          scratch,
          to: oneJob.to,
        });
    if (!oneOptimal) {
      mask.add(scratch.mask);
    }
    if (leading?.conflicts !== 0) {
      continue;
    }
    const sameLead = sameVertices(leading.vertices, origOne.vertices);
    if (sameLead && isSingleClean(singleState, two)) {
      const depTwo = singleState.deps[two];
      if (depTwo !== undefined) {
        mask.add(depTwo);
      }
      continue;
    }
    const remCrossings = bound.crossings - leading.crossings;
    if (remCrossings < 0) {
      continue;
    }
    const remLen = bound.length - leading.length;
    if (remCrossings === 0 && remLen < nodeGap(grid, twoJob.from, twoJob.to) - LENGTH_EPSILON) {
      continue;
    }
    const baseScore = scoreBound(grid, twoJob, remCrossings, remLen);
    const maxScore = sameLead ? Math.min(baseScore, origTwo.length + ROUTE_WEIGHTS.crossing * (standing.crossings - aloneOne.crossings)) : baseScore;
    occupancy.occupy(leading.vertices, one, 1);
    const trailing = freeSearch(context.find, {
      counter,
      from: twoJob.from,
      grid,
      history,
      maxCrossings: remCrossings,
      maxScore,
      occupancy,
      scratch,
      to: twoJob.to,
    });
    mask.add(scratch.mask);
    occupancy.occupy(leading.vertices, one, -1);
    let improved = false;
    if (trailing?.conflicts === 0) {
      const candidate = one === first ? { a: leading, b: trailing, cost: sumOf(leading, trailing) } : { a: trailing, b: leading, cost: sumOf(leading, trailing) };
      if (compareResult(candidate.cost, bound) < 0) {
        best = candidate;
        bound = candidate.cost;
        improved = true;
      }
    }
    if (sameLead && !improved && bound === standing) {
      const twoMask = pathMask(grid, origTwo.vertices);
      twoMask.add(scratch.mask);
      singleState.deps[two] = twoMask;
      singleState.checkedAt[two] = singleState.changes.length;
    }
  }

  return { mask, pair: best };
}

/* Result of checking one pair: kept routes and tile mask of all searches and replaced routes. */
interface PairKept {
  readonly a: Path;
  readonly b: Path;
  readonly mask: TileMask;
}

/* The routes to keep for two jobs: a rerouted pair when it is strictly better in (crossings, length, turning) than the pair it replaces, both sides counting the pair's crossings with every other route and with each other once; otherwise the routes they hold. The kept routes are back in the occupancy. */
function improvePair(context: Context, occupancy: Occupancy, held: PairInputs): PairKept {
  const { grid } = context;
  const { a, b, first, second, singleState } = held;
  const depMask = pathMask(grid, a.vertices);
  depMask.add(pathMask(grid, b.vertices));
  occupancy.occupy(a.vertices, first, -1);
  occupancy.occupy(b.vertices, second, -1);
  const aloneA: Cost = { conflicts: 0, crossings: occupancy.crossingsOf(a.vertices), length: a.length, turning: a.turning };
  const aloneB: Cost = { conflicts: 0, crossings: occupancy.crossingsOf(b.vertices), length: b.length, turning: b.turning };
  occupancy.occupy(a.vertices, first, 1);
  const standing: Cost = { conflicts: 0, crossings: aloneA.crossings + occupancy.crossingsOf(b.vertices), length: a.length + b.length, turning: a.turning + b.turning };
  occupancy.occupy(a.vertices, first, -1);
  const found = reroutePair(context, occupancy, { a, aloneA, aloneB, b, first, second, singleState }, standing);
  depMask.add(found.mask);
  const keep = found.pair ?? { a, b };
  occupancy.occupy(keep.a.vertices, first, 1);
  occupancy.occupy(keep.b.vertices, second, 1);

  return { a: keep.a, b: keep.b, mask: depMask };
}

interface PairLoopState {
  readonly changes: TileMask[];
  readonly occupancy: Occupancy;
  readonly pairMemo: Map<string, { readonly checkedAt: number; readonly mask: TileMask }>;
  readonly paths: (Path | undefined)[];
  readonly singleState: ImproveState;
}

function tryPair(context: Context, state: PairLoopState, first: number, second: number): boolean {
  const { grid } = context;
  const { changes, occupancy, pairMemo, paths, singleState } = state;
  const lo = first < second ? first : second;
  const hi = first < second ? second : first;
  const a = paths[lo];
  const b = paths[hi];
  if (a === undefined || b === undefined) {
    throw new Error(`the edges ${String(lo)} and ${String(hi)} should both be routed`);
  }
  const key = `${String(lo)}:${String(hi)}`;
  const memo = pairMemo.get(key);
  if (memo !== undefined && !maskDirty(changes, memo.checkedAt, memo.mask)) {
    return false;
  }
  const kept = improvePair(context, occupancy, { a, b, first: lo, second: hi, singleState });
  paths[lo] = kept.a;
  paths[hi] = kept.b;
  const improved = kept.a !== a || kept.b !== b;
  if (improved) {
    const oldAMask = pathMask(grid, a.vertices);
    const oldBMask = pathMask(grid, b.vertices);
    const newAMask = pathMask(grid, kept.a.vertices);
    const newBMask = pathMask(grid, kept.b.vertices);
    changes.push(oldAMask, oldBMask, newAMask, newBMask);
    kept.mask.add(newAMask);
    kept.mask.add(newBMask);
  }
  pairMemo.set(key, { checkedAt: changes.length, mask: kept.mask });

  return improved;
}

function runPairRound(context: Context, state: PairLoopState): boolean {
  const { jobs } = context;
  const { occupancy, paths } = state;
  let changed = false;
  for (let first = 0; first < jobs.length; first += 1) {
    const held = paths[first];
    const partners = held === undefined ? [] : [...crossingPartners(occupancy, first, held.vertices)].filter((other) => other > first).sort((a, b) => a - b);
    for (const second of partners) {
      if (!tryPair(context, state, first, second)) {
        continue;
      }
      changed = true;
      if (paths[first] !== held) {
        break;
      }
    }
  }
  for (let first = 0; first < jobs.length; first += 1) {
    const held = paths[first];
    const job = jobs[first];
    if (held === undefined || job === undefined) {
      continue;
    }
    const crossing = crossingPartners(occupancy, first, held.vertices);
    if (crossing.size === 0 && held.turning === 0) {
      continue;
    }
    const adjacent = [...adjacentPartners(occupancy, first, held.vertices)]
      .filter((other) => {
        if (crossing.size > 0) {
          return !crossing.has(other);
        }
        const otherJob = jobs[other];

        return otherJob !== undefined && (otherJob.from === job.from || otherJob.from === job.to || otherJob.to === job.from || otherJob.to === job.to);
      })
      .sort((a, b) => a - b);
    for (const second of adjacent) {
      if (tryPair(context, state, first, second)) {
        changed = true;
      }
      if (paths[first] !== held) {
        break;
      }
    }
  }

  return changed;
}

/* Rips up each pair of crossing routes and adjacent non-crossing blockers together and reroutes them in both orders (`improvePair`), which handles both direct swaps and two edges of a corridor pinching a third round a bend. Every kept change strictly lowers the totals in (crossings, length, turning), so the pass never makes the drawing worse; it stops after a round with no change or at the round cap. */
function improvePairs(context: Context, occupancy: Occupancy, start: readonly Path[], state: ImproveState): { readonly paths: readonly Path[]; readonly rounds: number } {
  const { rerouteRounds } = ROUTE_CONSTS;
  const paths: (Path | undefined)[] = [...start];
  const pairState: PairLoopState = { changes: state.changes, occupancy, pairMemo: new Map(), paths, singleState: state };
  let rounds = 0;
  const snapshot = (): readonly Path[] =>
    paths.map((path, index) => {
      if (path === undefined) {
        throw new Error(`the edge ${String(index)} was left unrouted`);
      }

      return path;
    });
  for (let changed = true; changed && rounds < rerouteRounds; rounds += 1) {
    changed = runPairRound(context, pairState);
  }

  return { paths: snapshot(), rounds };
}

function permutations(count: number): number[][] {
  if (count === 0) {
    return [[]];
  }

  return permutations(count - 1).flatMap((rest) => Array.from({ length: count }, (_, at) => [...rest.slice(0, at), count - 1, ...rest.slice(at)]));
}

/* The order the heuristic pass routes in: shortest unobstructed distance first, ties by key, so short edges take the direct tracks and long ones, which have more alternatives, go round them. */
function heuristicOrder(grid: Grid, jobs: readonly Job[]): number[] {
  const gap = (job: Job): number => {
    const a = grid.boxes[job.from];
    const b = grid.boxes[job.to];

    return a === undefined || b === undefined ? 0 : octileDistance({ x: Math.max(0, a.left - b.right, b.left - a.right), y: 0 }, { x: 0, y: Math.max(0, a.top - b.bottom, b.top - a.bottom) });
  };

  return jobs.map((_, index) => index).sort((a, b) => {
    const ja = jobs[a];
    const jb = jobs[b];
    if (ja === undefined || jb === undefined) {
      return 0;
    }

    return gap(ja) - gap(jb) || byKey(edgeKey(ja.edge), edgeKey(jb.edge));
  });
}

/**
 * Routes the edges in each of several fixed orders between free ports of their nodes, with no improvement pass: the space the exhaustive tests search.
 * @param nodes - The nodes, already on the grid.
 * @param edges - The edges.
 * @param orders - The orders to route the edges in, each as indices into `edges`.
 * @returns The total crossings, length and turning for each order.
 * @throws Error - as `routeGraph` does when some edge has no route.
 */
export function routeInEveryOrder(nodes: readonly RouteNode[], edges: readonly RouteEdge[], orders: readonly (readonly number[])[]): readonly Cost[] {
  const snapped = nodes.map((node) => snap(node));
  const grid = buildGrid(snapped, edges);
  const jobs = makeEnds(snapped, edges);
  const position = new Map(jobs.map((job, at) => [edgeKey(job.edge), at] as const));

  const canonical = orders.map((order) =>
    order.map((index) => {
      const edge = edges[index];
      const at = edge === undefined ? undefined : position.get(edgeKey(edge));
      if (at === undefined) {
        throw new Error(`the order names edge ${String(index)}, which is not one of the edges`);
      }

      return at;
    }),
  );

  return [...inEachOrder(contextOf(grid, jobs), canonical)].map((attempt) => costOf(grid, attempt));
}

/* Routes the jobs once in each order, in turn. */
function* inEachOrder(context: Context, orders: readonly (readonly number[])[]): Generator<Routed, void, undefined> {
  for (const order of orders) {
    yield sequential(context, order);
  }
}

/* A cost no routing of the jobs can beat: no crossings, and each edge on the path its own search finds with no other route on the grid, which no other route can shorten or straighten. Undefined when some job has no unobstructed path. */
function loneBound(context: Context): Cost | undefined {
  const { counter, grid, jobs, scratch } = context;
  const occupancy = new Occupancy(grid);
  const history = new Int32Array(grid.vertexCount);
  const paths: Path[] = [];
  for (const job of jobs) {
    const path = freeSearch(context.find, { counter, from: job.from, grid, history, occupancy, scratch, to: job.to });
    if (path === undefined) {
      return undefined;
    }
    paths.push(path);
  }

  return { ...costOf(grid, { occupancy, paths }), crossings: 0 };
}

/* The cost of a sequential routing, measured on its polylines. */
function costOf(grid: Grid, attempt: Routed): Cost {
  return { ...totalsOfPolylines(grid, attempt.paths), conflicts: 0, turning: totals(attempt.paths).turning };
}

/* A fresh pass over the jobs: its own search arrays, congestion history and count of states expanded. */
function contextOf(grid: Grid, jobs: readonly Job[], find = search): Context {
  return { counter: { expanded: 0 }, find, grid, history: new Int32Array(grid.vertexCount), jobs, scratch: makeScratch(grid) };
}

/* The outcome of the routing pass: the path for each job and the improvement rounds it ran. */
interface Pass {
  readonly occupancy: Occupancy;
  readonly orders: number;
  readonly paths: readonly Path[];
  readonly rounds: number;
}

/* The orders the router tries: every order at or below `EXHAUSTIVE_EDGE_LIMIT` jobs, else the heuristic order. */
function ordersFor(grid: Grid, jobs: readonly Job[]): readonly (readonly number[])[] {
  return jobs.length <= EXHAUSTIVE_EDGE_LIMIT ? permutations(jobs.length) : [heuristicOrder(grid, jobs)];
}

/* One routing pass: each of `orders` in turn, the best kept, then single, pair (crossing and adjacent blocker) and post-pair cleanup rerouting. The orders stop at the first whose cost reaches `loneBound`: no later order can be strictly better, and only a strictly better order replaces the one kept, so the pass keeps what trying every order would. */
function routeJobs(context: Context, orders: readonly (readonly number[])[]): Pass {
  const { grid, jobs } = context;
  let chosen: Routed | undefined;
  let chosenCost: Cost | undefined;
  let tried = 0;
  const bound = orders.length > 1 ? loneBound(context) : undefined;
  for (const attempt of inEachOrder(context, orders)) {
    const cost = costOf(grid, attempt);
    if (chosenCost === undefined || compareResult(cost, chosenCost) < 0) {
      chosen = attempt;
      chosenCost = cost;
    }
    tried += 1;
    if (bound !== undefined && compareResult(cost, bound) <= 0) {
      break;
    }
  }
  if (chosen === undefined) {
    throw new Error('the router tried no routing order');
  }
  const singleState: ImproveState = {
    changes: [],
    checkedAt: new Array<number>(jobs.length).fill(0),
    deps: Array.from({ length: jobs.length }),
  };
  const single = improve(context, chosen, singleState);
  const beforePairs = singleState.changes.length;
  const pairs = improvePairs(context, chosen.occupancy, single.paths, singleState);
  const cleanup = singleState.changes.length > beforePairs ? improve(context, { occupancy: chosen.occupancy, paths: pairs.paths }, singleState) : { paths: pairs.paths, rounds: 0 };

  return { occupancy: chosen.occupancy, orders: tried, paths: cleanup.paths, rounds: single.rounds + pairs.rounds + cleanup.rounds };
}

function makeEnds(nodes: readonly RouteNode[], edges: readonly RouteEdge[]): readonly Job[] {
  const index = new Map(nodes.map((node, at) => [node.id, at] as const));
  const pairs = new Set<string>();

  return edges.map((edge) => {
    const from = index.get(edge.from);
    const to = index.get(edge.to);
    if (from === undefined || to === undefined) {
      throw new Error(`the edge ${edgeKey(edge)} names a node that is not in the graph`);
    }
    if (from === to) {
      throw new Error(`the edge ${edgeKey(edge)} joins a node to itself, which has no octilinear route between two ports of one box`);
    }
    if (pairs.has(pairKey(edge))) {
      throw new Error(`the edge ${edgeKey(edge)} joins the same two nodes as an earlier edge; merge them before routing`);
    }
    pairs.add(pairKey(edge));

    return { edge, from, to };
  }).sort((a, b) => byKey(edgeKey(a.edge), edgeKey(b.edge)));
}

/* Code-unit order, so the order never depends on the locale the build runs in. */
function byKey(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function snapNearInt(value: number): number {
  const rounded = Math.round(value);

  return Math.abs(value - rounded) < EPSILON ? rounded || 0 : value;
}

function toPoints(grid: Grid, path: Path): readonly Point[] {
  const { pitch } = ROUTE_CONSTS;

  return simplify(
    path.vertices.map((vertex) => ({
      x: snapNearInt(((grid.vx[vertex] ?? 0) + grid.left) * pitch),
      y: snapNearInt(((grid.vy[vertex] ?? 0) + grid.top) * pitch),
    })),
  );
}

function totalsOfPolylines(grid: Grid, paths: readonly Path[]): { readonly crossings: number; readonly length: number } {
  const polylines = paths.map((path) => toPoints(grid, path));

  return { crossings: countCrossings(polylines), length: polylines.reduce((sum, points) => sum + polylineLength(points), 0) };
}

/**
 * Routes every edge of a laid-out graph as an octilinear polyline through the channels between the node boxes. Every edge runs from a port on the boundary of its first node's box to a port on its second's; no segment enters a box it does not end at or comes within `NODE_CLEARANCE` of it; edges that do not cross keep `TRACK_CLEARANCE` apart; crossings and then length are minimised as described in the module comment.
 * @param nodes - The nodes, each with its box centre and size; every half-size must be a multiple of `GRID_PITCH`.
 * @param edges - The edges, each joining two different nodes, at most one per pair of nodes.
 * @param subgraphs - Groups enclosing their direct children.
 * @returns The nodes snapped to the grid with interchangeable siblings reordered, the routed edges in input order, the area they cover and the router's statistics.
 * @throws Error - when an edge names an unknown node, joins a node to itself or repeats a pair; when snapped boxes touch; when some edge has no valid route; or when the result fails `checkRoutes` or `checkSharedGrid`, which the construction rules out.
 */
export function routeGraph(nodes: readonly RouteNode[], edges: readonly RouteEdge[], subgraphs: readonly RouteSubgraph[] = []): RouteResult {
  return routeWithSearch(nodes, edges, subgraphs, search);
}

/**
 * Route with a checkpointed search. Forced searches always run against the current displacement history.
 * @param nodes - The placed nodes, in grid index order.
 * @param edges - The links to route.
 * @param subgraphs - Groups enclosing their direct children.
 * @param find - The search to use for free paths.
 * @returns The same checked drawing as `routeGraph`.
 */
export function routeWithSearch(nodes: readonly RouteNode[], edges: readonly RouteEdge[], subgraphs: readonly RouteSubgraph[], find: typeof search): RouteResult {
  const { pitch } = ROUTE_CONSTS;
  const snapped = nodes.map((node) => snap(node));
  const snappedSubgraphs = subgraphs.map((subgraph) => snapSubgraph(subgraph));
  const subgraphViolations = checkSubgraphs(snapped, snappedSubgraphs);
  if (subgraphViolations.length > 0) {
    throw new Error(`the router received invalid subgraphs: ${subgraphViolations.map((violation) => `${violation.subgraph} ${violation.detail}`).join('; ')}`);
  }
  const grid = buildGrid(snapped, edges, snappedSubgraphs);
  const context = contextOf(grid, makeEnds(snapped, edges), find);
  const pass = routeJobs(context, ordersFor(grid, context.jobs));
  const { jobs, counter, history, scratch } = context;
  const { occupancy, rounds } = pass;
  const { nodes: placed, paths } = orderSiblings(snapped, snappedSubgraphs, {
    distance: (from, to) => nodeGap(grid, from, to),
    jobs, occupancy, paths: pass.paths,
    search: (from, to, budget) => freeSearch(context.find, {
      counter, from, grid, history, maxCrossings: budget.crossings,
      maxScore: budget.length + budget.crossings * ROUTE_WEIGHTS.crossing + budget.turning * BEND_PENALTY,
      occupancy, scratch, to,
    }),
  });
  const routes = jobs.map((job, index): RoutedEdge => {
    const path = paths[index];
    if (path === undefined) {
      throw new Error(`the edge ${edgeKey(job.edge)} was left unrouted`);
    }
    if (new Set(path.vertices).size !== path.vertices.length) {
      throw new Error(`the route for ${edgeKey(job.edge)} visits a grid vertex twice`);
    }

    return { from: job.edge.from, points: toPoints(grid, path), to: job.edge.to };
  });
  const bundled = bundleRoutes(placed, routes, snappedSubgraphs);
  const routedByKey = new Map(bundled.map((edge) => [edgeKey(edge), { ...edge, points: edge.points.map(trimmed) }]));
  const routed = edges.flatMap((edge) => routedByKey.get(edgeKey(edge)) ?? []);
  const bounds: Rect = { bottom: (grid.top + grid.rows - 1) * pitch, left: grid.left * pitch, right: (grid.left + grid.cols - 1) * pitch, top: grid.top * pitch };
  const violations = [...checkRoutes(placed, routed, snappedSubgraphs), ...checkSharedGrid(routed, pitch, { origin: { x: bounds.left, y: bounds.top } })];
  if (violations.length > 0) {
    throw new Error(`the router produced an invalid drawing: ${violations.map((violation) => `${violation.edge} ${violation.detail}`).join('; ')}`);
  }
  const polylines = routed.map((edge) => edge.points);

  return {
    bounds,
    edges: routed,
    nodes: placed,
    stats: { crossings: countCrossings(polylines), expanded: context.counter.expanded, length: polylines.reduce((sum, points) => sum + polylineLength(points), 0), orders: pass.orders, rounds },
    subgraphs: snappedSubgraphs,
  };
}

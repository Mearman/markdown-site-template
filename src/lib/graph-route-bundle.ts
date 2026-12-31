import { checkRoutes, segmentDistance, segmentsOf, TRACK_CLEARANCE } from './graph-route-check';
import type { RouteNode, RouteSubgraph, RoutedEdge } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import { TOUCH } from './routing';
import type { Point } from './routing';

/* Project onto a unit axis shared by both directions of a track. The offset is the signed perpendicular distance to the origin. */
function run(a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const vertical = Math.abs(dx) < TOUCH;
  const horizontal = Math.abs(dy) < TOUCH;
  const x = vertical ? 0 : horizontal ? 1 : Math.SQRT1_2;
  const y = vertical ? 1 : horizontal ? 0 : Math.sign(dx * dy) * Math.SQRT1_2;
  const start = a.x * x + a.y * y;
  const end = b.x * x + b.y * y;

  return { a, b, forward: end > start, hi: Math.max(start, end), lo: Math.min(start, end), offset: a.y * x - a.x * y, x, y };
}

type Run = ReturnType<typeof run>;

const parallel = (one: Run, two: Run): boolean => one.x === two.x && one.y === two.y;
const overlap = (one: Run, two: Run): number => Math.max(0, Math.min(one.hi, two.hi) - Math.max(one.lo, two.lo));

/* A move can free the next track for another edge that was tried earlier. */
const BUNDLE_PASSES = 3;

/* Length drawn side by side on consecutive tracks, counting each neighbour. */
function alongside(line: Run, peers: readonly Run[]): number {
  let total = 0;
  for (const peer of peers) {
    if (parallel(line, peer) && Math.abs(Math.abs(peer.offset - line.offset) - GRID_PITCH) < TOUCH) {
      total += overlap(line, peer);
    }
  }

  return total;
}

interface Route {
  readonly edge: RoutedEdge;
  readonly runs: readonly Run[];
}

/* The whole slide lies between the outer ends on both axes. Runs beyond the next track cannot affect its score or clearance. */
function bendsOf(route: Route, i: number, peers: readonly Run[]) {
  const first = route.runs[i - 1];
  const line = route.runs[i];
  const last = route.runs[i + 1];
  if (first === undefined || line === undefined || last === undefined || !parallel(first, last) || first.forward !== last.forward) {
    return undefined;
  }
  const margin = GRID_PITCH + TOUCH;
  const left = Math.min(first.a.x, last.b.x) - margin;
  const right = Math.max(first.a.x, last.b.x) + margin;
  const top = Math.min(first.a.y, last.b.y) - margin;
  const bottom = Math.max(first.a.y, last.b.y) + margin;
  const close = peers.filter(({ a, b }) => Math.max(a.x, b.x) >= left && Math.min(a.x, b.x) <= right && Math.max(a.y, b.y) >= top && Math.min(a.y, b.y) <= bottom);

  return { first, i, last, line, peers: close, route };
}

type Bends = NonNullable<ReturnType<typeof bendsOf>>;

/* Sliding the middle run across one track moves its two 45 degree bends a diagonal step along the legs. Either leg can gain a longer parallel, even when the middle run itself has no neighbour. */
function slides({ first, line, last, peers }: Bends) {
  const parallels = peers.filter((peer) => parallel(line, peer));
  const neighbours = peers.filter((peer) => parallel(first, peer) && [first, last].some((leg) => Math.abs(Math.abs(leg.offset - peer.offset) - GRID_PITCH) < TOUCH));
  const shared = alongside(line, parallels);
  const legs = alongside(first, neighbours) + alongside(last, neighbours);
  const choices = [];
  for (const sign of [-1, 1]) {
    const shorter = first.forward === (sign < 0) ? first : last;
    const limit = shorter.hi - shorter.lo - GRID_PITCH / 2;
    for (let tracks = 1; tracks * GRID_PITCH * Math.SQRT2 <= limit + TOUCH; tracks += 1) {
      const travel = sign * tracks * GRID_PITCH * Math.SQRT2;
      const slide = (p: Point): Point => ({ x: p.x + first.x * travel, y: p.y + first.y * travel });
      const moved = run(slide(line.a), slide(line.b));
      const left = run(first.a, moved.a);
      const right = run(moved.b, last.b);
      const middleGain = alongside(moved, parallels) - shared;
      const legGain = alongside(left, neighbours) + alongside(right, neighbours) - legs;
      const gain = middleGain + legGain;
      /* Don't pull a distant line across the drawing for a brief overlap. */
      const alone = gain > TOUCH && Math.max(middleGain, legGain) >= tracks * GRID_PITCH - TOUCH;
      if (alone || (tracks === 1 && shared > TOUCH && middleGain + shared >= GRID_PITCH - TOUCH)) {
        choices.push({ alone, gain, left, moved, right, tracks });
      }
    }
  }

  return choices.sort((a, b) => b.gain - a.gain || a.tracks - b.tracks);
}

/* Keep every crossing exactly where it is. No other route may meet the original or proposed run or the portions added to or removed from its two legs. */
function clear(old: Run, moved: Run, peers: readonly Run[]): boolean {
  const gap = TRACK_CLEARANCE - TOUCH;

  return peers.every(({ a, b }) =>
    segmentDistance(old.a, old.b, a, b) >= gap && segmentDistance(moved.a, moved.b, a, b) >= gap
    && segmentDistance(old.a, moved.a, a, b) >= gap && segmentDistance(old.b, moved.b, a, b) >= gap);
}

type Slide = ReturnType<typeof slides>[number];

interface Obstacles {
  readonly nodes: readonly RouteNode[];
  readonly subgraphs: readonly RouteSubgraph[];
}

function applySlide({ i, line, peers, route }: Bends, { left, moved, right }: Slide, obstacles: Obstacles): Route | undefined {
  if (!clear(line, moved, peers)) {
    return undefined;
  }
  const runs = route.runs.with(i - 1, left).with(i, moved).with(i + 1, right);
  if (runs.some(({ a, b }, index) => runs.slice(index + 2).some((other) => segmentDistance(a, b, other.a, other.b) < TRACK_CLEARANCE - TOUCH))) {
    return undefined;
  }
  const edge = { ...route.edge, points: route.edge.points.with(i, moved.a).with(i + 1, moved.b) };

  return checkRoutes(obstacles.nodes, [edge], obstacles.subgraphs).length === 0 ? { edge, runs } : undefined;
}

/* A pair of adjacent tracks can close a gap even if the nearer one alone would lose as much overlap as it gains. Score the second move against the first one's new position, so their shared length is counted once. */
function follow(routes: readonly Route[], { line, route }: Bends, { choice, next }: { readonly choice: Slide; readonly next: Route }, obstacles: Obstacles) {
  const shift = choice.moved.offset - line.offset;
  for (const [index, other] of routes.entries()) {
    if (other === route) {
      continue;
    }
    for (const [i, neighbour] of other.runs.entries()) {
      if (!parallel(line, neighbour) || Math.abs(line.offset - neighbour.offset - shift) > TOUCH || overlap(line, neighbour) < TOUCH) {
        continue;
      }
      const peers = routes.filter((candidate) => candidate !== other).flatMap((candidate) => candidate === route ? next.runs : candidate.runs);
      const second = bendsOf(other, i, peers);
      if (second === undefined) {
        continue;
      }
      const step = slides(second).find(({ moved }) => Math.abs(moved.offset - line.offset) < TOUCH);
      if (step !== undefined && choice.gain + step.gain > TOUCH) {
        const moved = applySlide(second, step, obstacles);
        if (moved !== undefined) {
          return { index, moved };
        }
      }
    }
  }

  return undefined;
}

/* One improvement per route on a pass. Commit a second move only with its partner. */
function improve(routes: readonly Route[], route: Route, obstacles: Obstacles) {
  const peers = routes.filter((other) => other !== route).flatMap((other) => other.runs);
  for (let i = 1; i + 1 < route.runs.length; i += 1) {
    const bends = bendsOf(route, i, peers);
    if (bends === undefined) {
      continue;
    }
    for (const choice of slides(bends)) {
      const next = applySlide(bends, choice, obstacles);
      if (next === undefined) {
        continue;
      }
      const partner = choice.alone ? undefined : follow(routes, bends, { choice, next }, obstacles);
      if (choice.alone || partner !== undefined) {
        return { next, partner };
      }
    }
  }

  return undefined;
}

/**
 * Slide pairs of bends along parallel legs pointing the same way. One leg gains exactly what the other loses, preserving length, turns and ports.
 * @param nodes - Snapped boxes to keep clear of.
 * @param edges - Simplified routes in the router's canonical edge order.
 * @param subgraphs - Snapped groups and headers.
 * @returns Routes in the same order, preferring adjacent tracks among ties.
 */
export function bundleRoutes(nodes: readonly RouteNode[], edges: readonly RoutedEdge[], subgraphs: readonly RouteSubgraph[]): readonly RoutedEdge[] {
  const routes: Route[] = edges.map((edge) => ({ edge, runs: segmentsOf(edge.points).map(([a, b]) => run(a, b)) }));
  const obstacles = { nodes, subgraphs };
  for (let pass = 0; pass < BUNDLE_PASSES; pass += 1) {
    let changed = false;
    for (const [index, route] of routes.entries()) {
      const move = improve(routes, route, obstacles);
      if (move !== undefined) {
        routes[index] = move.next;
        if (move.partner !== undefined) {
          routes[move.partner.index] = move.partner.moved;
        }
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }

  return routes.map(({ edge }) => edge);
}

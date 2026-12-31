import { NoFreeTracks, routeMissing } from './graph-browser-route';
import type { RayOptions } from './graph-browser-route';
import type { GraphGeometry } from './graph-drawing-view';
import { countCrossings, edgeKey, polylineLength } from './graph-route-check';
import type { RoutedEdge } from './graph-route-check';
import type { Point } from './routing';

/* The ray search gives each link whichever free port is cheapest when its turn comes, and moves an earlier link only when a later one has no other way through. Two links at one busy node can then hold each other's better port. Rip up a link, or two links that cross at a shared node, route them again with everything else fixed, and keep the result only if (crossings, length, bends) strictly improve. A pair is routed in both orders, which is what lets two ports change places. */

/** Passes over the crossing links. Each keeps only strict improvements, so more passes can only reduce the cost. */
export const IMPROVE_ROUNDS = 3;

const EPSILON = 1e-6;

interface Cost {
  readonly crossings: number;
  readonly length: number;
  readonly turns: number;
}

interface Box {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

function boxOf(points: readonly Point[]): Box {
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);

  return { bottom: Math.max(...ys), left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys) };
}

const apart = (a: Box, b: Box): boolean => a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top;

function better(a: Cost, b: Cost): boolean {
  return a.crossings !== b.crossings ? a.crossings < b.crossings : Math.abs(a.length - b.length) > EPSILON ? a.length < b.length : a.turns < b.turns;
}

/* A route's crossings with the routes beside it, all that a reroute can change. */
class Drawing {
  readonly routes: RoutedEdge[];

  private readonly boxes: Box[];

  constructor(routes: readonly RoutedEdge[]) {
    this.routes = [...routes];
    this.boxes = routes.map(({ points }) => boxOf(points));
  }

  set(index: number, route: RoutedEdge): void {
    this.routes[index] = route;
    this.boxes[index] = boxOf(route.points);
  }

  /** Crossings of a polyline with every route outside `except`. */
  crossings(points: readonly Point[], except: ReadonlySet<number>): number {
    const box = boxOf(points);
    let total = 0;
    for (const [index, route] of this.routes.entries()) {
      const other = this.boxes[index];
      if (!except.has(index) && other && !apart(box, other)) {
        total += countCrossings([points, route.points]);
      }
    }

    return total;
  }

  /** Cost of the routes at `indices`, counting each crossing among them once. */
  cost(indices: readonly number[], routes: readonly RoutedEdge[]): Cost {
    const except = new Set(indices);
    const lines = routes.map(({ points }) => points);

    return {
      crossings: lines.reduce((sum, points) => sum + this.crossings(points, except), 0) + countCrossings(lines),
      length: lines.reduce((sum, points) => sum + polylineLength(points), 0),
      turns: lines.reduce((sum, points) => sum + Math.max(0, points.length - 2), 0),
    };
  }

  held(indices: readonly number[]): Cost {
    return this.cost(indices, indices.flatMap((index) => this.routes[index] ?? []));
  }
}

interface Job {
  readonly options: RayOptions;
  readonly placement: GraphGeometry;
}

/* Route the ripped edges one at a time, in the given order, each against everything already fixed. */
function reroute({ placement, options }: Job, drawing: Drawing, ripped: readonly number[]): readonly RoutedEdge[] | undefined {
  const keep = drawing.routes.filter((_, index) => !ripped.includes(index));
  const fresh: RoutedEdge[] = [];
  try {
    for (const index of ripped) {
      const edge = drawing.routes[index];
      if (!edge) {
        return undefined;
      }
      const placed = [...keep, ...fresh];
      const [route] = routeMissing({ ...placement, edges: placed }, [...placed, edge], options);
      if (!route) {
        return undefined;
      }
      fresh.push(route);
    }
  } catch (error) {
    if (error instanceof NoFreeTracks) {
      return undefined;
    }
    throw error;
  }

  return fresh;
}

function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  return items.length < 2 ? [items] : items.flatMap((item, at) => permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]));
}

function trial(job: Job, drawing: Drawing, ripped: readonly number[]): boolean {
  const before = drawing.held(ripped);
  let best: { readonly cost: Cost; readonly routes: readonly RoutedEdge[]; readonly order: readonly number[] } | undefined;
  for (const order of permutations(ripped)) {
    const routes = reroute(job, drawing, order);
    if (routes) {
      const cost = drawing.cost(ripped, routes);
      if (better(cost, best?.cost ?? before)) {
        best = { cost, order, routes };
      }
    }
  }
  if (!best) {
    return false;
  }
  for (const [at, index] of best.order.entries()) {
    const route = best.routes[at];
    if (route) {
      drawing.set(index, route);
    }
  }

  return true;
}

function shares(a: RoutedEdge, b: RoutedEdge): boolean {
  return a.from === b.from || a.from === b.to || a.to === b.from || a.to === b.to;
}

/**
 * Reduce the crossings of a routed drawing by routing links again, one link at a time and then each pair that crosses at a shared node, with every other route and its ports fixed. Boxes never move and every route comes from `routeMissing`, so the result is as valid as a first routing.
 * @param placement - The boxes and the routes to improve, in grid coordinates.
 * @param options - Search costs and limits for each new join, and an optional checkpoint for each.
 * @param rounds - The most passes over the crossing links.
 * @returns The routes in their original order, never costing more in (crossings, length, bends) than the input.
 */
export function improveRoutes(placement: GraphGeometry, options: RayOptions, rounds = IMPROVE_ROUNDS): readonly RoutedEdge[] {
  const drawing = new Drawing(placement.edges);
  const job = { options, placement };
  for (let round = 0, changed = true; changed && round < rounds; round += 1) {
    changed = false;
    const crossing = drawing.routes
      .map((route, index) => ({ crossings: drawing.crossings(route.points, new Set([index])), index, key: edgeKey(route) }))
      .filter(({ crossings }) => crossings > 0)
      .sort((a, b) => b.crossings - a.crossings || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const { index } of crossing) {
      const route = drawing.routes[index];
      if (!route || drawing.crossings(route.points, new Set([index])) === 0) {
        continue;
      }
      changed = trial(job, drawing, [index]) || changed;
      const current = drawing.routes[index] ?? route;
      const partners = drawing.routes
        .flatMap((other, at) => at !== index && shares(current, other) && countCrossings([current.points, other.points]) > 0 ? [at] : []);
      for (const partner of partners) {
        changed = trial(job, drawing, [index, partner]) || changed;
      }
    }
  }

  return drawing.routes;
}

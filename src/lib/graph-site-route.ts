import type { Graph } from './graph';
import { BUNDLE_GAP, browserProblem, placeBrowserGraph } from './graph-browser-layout';
import { HUB_DEGREE } from './graph-browser-position';
import { validGeometry, widenedBounds } from './graph-browser-reuse';
import type { Limits } from './graph-browser-reuse';
import { improveRoutes } from './graph-browser-improve';
import { NoFreeTracks, routeMissing } from './graph-browser-route';
import type { RayOptions } from './graph-browser-route';
import type { GraphGeometry } from './graph-drawing-view';
import type { PlacedRoute, RouteProblem, StraightCost } from './graph-layout-refine';
import { countCrossings, polylineLength } from './graph-route-check';
import type { RouteEdge, RouteNode } from './graph-route-check';
import { routeKeyOf, routeMemoised, routeParameters } from './graph-route-memo';
import type { RouteStore } from './graph-route-memo';
import { digest } from './graph-route-steps';

/* A static build can compare more joins than a live edit. Limit the extra
   distance worth travelling to avoid a crossing to 36 grid pitches. */
const BUILD_SEARCH: RayOptions = { alternatives: 1400, bend: 7, budget: 2400, crossing: 36, distance: 1.1 };
/* Bump when the track search or ordering changes. The placement and all
   the occupied tracks at the start already participate in the key. */
const RAY_VERSION = 5;

interface Outcome {
  readonly result: PlacedRoute;
  readonly reused: boolean;
  readonly bundled?: boolean;
}

function straightCost(nodes: readonly RouteNode[], edges: readonly RouteEdge[]): StraightCost {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const lines = edges.map(({ from, to }) => {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) {
      throw new Error('edge leaves the graph');
    }

    return [a, b];
  });

  return { crossings: countCrossings(lines), length: lines.reduce((total, line) => total + polylineLength(line), 0) };
}

/* Each completed link occupies tracks the next query must avoid. A change
   to the next pair or its direction invalidates that link and its suffix,
   while every preceding search is still safe to reuse. The pass that routes
   crossing links again follows the same chain, since what it tries and keeps
   depends only on the searches before it. */
function fill(placement: GraphGeometry, edges: readonly RouteEdge[], first: string, store: Readonly<RouteStore>): GraphGeometry | undefined {
  let prefix = first;
  const memo: NonNullable<RayOptions['memo']> = (edge, reverse, solve) => {
    if (!store.stages) {
      return solve();
    }
    prefix = digest([prefix, edge.from, edge.to, reverse]);

    return store.stages.ray(prefix, solve);
  };
  try {
    const options = { ...BUILD_SEARCH, memo };
    const routes = [...placement.edges, ...routeMissing(placement, edges, options)];

    const edgesImproved = improveRoutes({ ...placement, edges: routes }, options);
    // The search may leave the placement box to go round a busy group, so the bounds follow the routes as they do in the browser.
    const bounds = edgesImproved.reduce<Limits>((limits, { points }) => widenedBounds(limits, points), placement.bounds);

    return { ...placement, bounds: { ...placement.bounds, ...bounds }, edges: edgesImproved };
  } catch (error) {
    if (error instanceof NoFreeTracks) {
      return undefined;
    }
    throw error;
  }
}

/* Keep exactly the crossing limits used by the exported-site test. A fast
   search may leave a link unroutable or exceed a limit. The full grid
   search handles those graphs, as it does graphs with no large bundles. */
function tryBundles(graph: Graph, problem: RouteProblem, store: Readonly<RouteStore>): Outcome | undefined {
  const input = browserProblem(graph);
  if (![...input.neighbours.values()].some((list) => list.length >= HUB_DEGREE)) {
    return undefined;
  }
  const placement = placeBrowserGraph(input);
  if (!placement.edges.length) {
    return undefined;
  }
  const first = digest([RAY_VERSION, BUILD_SEARCH, routeParameters(), placement]);
  const key = digest([first, routeKeyOf(problem)]);
  const saved = store.read(key);
  if (saved) {
    return { bundled: true, result: saved, reused: true };
  }
  const geometry = fill(placement, problem.edges, first, store);
  if (geometry?.edges.length !== problem.edges.length || !validGeometry(geometry)) {
    return undefined;
  }
  const straight = straightCost(geometry.nodes, problem.edges);
  const crossings = countCrossings(geometry.edges.map(({ points }) => points));
  if (crossings > straight.crossings || problem.candidates.some(({ nodes }) => crossings > straightCost(nodes, problem.edges).crossings)) {
    return undefined;
  }
  const length = geometry.edges.reduce((sum, edge) => sum + polylineLength(edge.points), 0);
  const result = {
    ...geometry,
    layout: { after: straight, before: straight, candidates: 1, gap: BUNDLE_GAP, moves: 0, rounds: 0 },
    stats: { crossings, expanded: 0, length, orders: 1, rounds: 0 },
  };
  store.write(key, result);

  return { bundled: true, result, reused: false };
}

/**
 * Use the same checked site drawing in the CLI, the export and development.
 * @param graph - Validated public nodes, links and groups.
 * @param problem - The force placements used for the crossing comparison and full search.
 * @param store - Completed maps and intermediate searches.
 * @returns The checked drawing and its cache status.
 */
export function routeSite(graph: Graph, problem: RouteProblem, store: Readonly<RouteStore>): Outcome {
  return tryBundles(graph, problem, store) ?? routeMemoised(problem, store);
}

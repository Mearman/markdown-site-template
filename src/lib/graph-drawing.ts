import { join } from 'node:path';

import { drawingOf as drawGeometry } from './graph-drawing-view';
import type { GraphDrawing } from './graph-drawing-view';
import { layoutCompound } from './graph-compound';
import type { Graph } from './graph';
import { nodeSize } from './graph-label';
import { pairKey } from './graph-route-check';
import type { RouteProblem } from './graph-layout-refine';
import type { RouteResult } from './graph-route';
import type { RouteEdge } from './graph-route-check';
import { GRID_PITCH, portDemand } from './graph-route-grid';
import { ROUTE_CACHE_DIRECTORY, directoryStore, layeredStore, memoryStore } from './graph-route-memo';
import type { RouteStore } from './graph-route-memo';
import { routeSite } from './graph-site-route';
import type { StepListener } from './graph-route-steps';

/** The least channel width tried, in parallel tracks the layout leaves between two neighbouring boxes. Every edge end sits exactly on its slot, the evenly spaced point for its place among the ends on its side (`slotOffsets`), so an end cannot slide along its side to line up with a track across a narrow channel; it has to jog in the channel instead. Three tracks leave too little room for that jog where two well-linked sides face each other, and an edge then cannot reach its slots. From four, every edge does, and every candidate is refined and the one with the fewest straight-line crossings is routed, so a width that suits the graph better is found rather than fixed. The built graph test fails, naming the edge, if a graph ever leaves an edge off its slots at these widths. */
export const LEAST_CHANNEL_TRACKS = 4;

/** How many channel widths are tried, one more track each from `LEAST_CHANNEL_TRACKS`. */
export const CHANNEL_WIDTHS_TRIED = 3;

/** The base channel widths, in tracks. Citation hubs raise all three widths together. */
export const CHANNEL_TRACK_CANDIDATES: readonly number[] = Array.from({ length: CHANNEL_WIDTHS_TRIED }, (_, extra) => LEAST_CHANNEL_TRACKS + extra);

/**
 * The layout gap that leaves `tracks` free grid lines between boxes once both are snapped to the grid: a box side lies on a grid line, the lines between two boxes are the gap in pitches less one, and snapping two centres can close the gap by up to one pitch.
 * @param tracks - The free grid lines to leave between two boxes.
 * @returns The least gap between boxes to give the force layout.
 */
export const channelGap = (tracks: number): number => (tracks + 2) * GRID_PITCH;

/**
 * The drawing problem a graph poses: one compound layout per candidate width, shifted up to fit the busiest node, each title and degree checked against its fixed box before consulting the layout cache, nested URL subgraphs placed around their children, and one edge per pair of joined nodes, since edges of different kinds between the same two nodes are drawn as one line.
 * @param graph - The published graph.
 * @param store - Reuse matching force layouts for the whole site and individual groups.
 * @returns The edges and candidate placements to give `placeAndRoute`.
 */
export function routeProblemOf(graph: Graph, store?: Readonly<RouteStore>): RouteProblem {
  const pairs = new Map<string, RouteEdge>();
  for (const link of graph.edges) {
    const key = pairKey(link);
    if (!pairs.has(key)) {
      pairs.set(key, { from: link.from, to: link.to });
    }
  }

  const edges = [...pairs.values()];
  const { degrees, tracksPerSide } = portDemand(edges);
  const minimumTracks = Math.max(LEAST_CHANNEL_TRACKS, tracksPerSide);
  const sized = graph.nodes.map((item) => ({ ...nodeSize(item, degrees.get(item.id) ?? 0), id: item.id }));

  return {
    candidates: CHANNEL_TRACK_CANDIDATES.map((tracks) => {
      const gap = channelGap(tracks + minimumTracks - LEAST_CHANNEL_TRACKS);
      const placed = layoutCompound(sized, graph.edges, graph.subgraphs, store?.stages ? { gap, position: store.stages.position } : gap);

      return {
        gap,
        nodes: placed.nodes,
        subgraphs: placed.subgraphs,
      };
    }),
    edges,
  };
}

let processStore: RouteStore | undefined;

/**
 * The store the build and the dev server route through: this process's memory first, then the cache directory the `route:graph` task fills.
 * @param listener - Report checkpoint progress when the command line creates the store.
 * @returns The store, made once per process.
 */
export function siteRouteStore(listener?: StepListener): RouteStore {
  processStore ??= layeredStore(memoryStore(), directoryStore(join(process.env.SITE_ROOT ?? process.cwd(), ROUTE_CACHE_DIRECTORY), listener));

  return processStore;
}

/**
 * Project a build result into the viewer, leaving routing statistics on the server.
 * @param graph - The public graph supplying labels and addresses.
 * @param routed - The complete result from the build router.
 * @returns The map in drawing coordinates.
 */
export function drawingOf(graph: Graph, routed: RouteResult): GraphDrawing {
  const { bounds, edges, nodes, subgraphs } = routed;

  return drawGeometry(graph, { bounds, edges, nodes, subgraphs });
}

/**
 * Places and routes the whole graph for drawing. The layout and the routing are pure functions of the graph, so every build draws the same picture; the routing is memoised by content through `siteRouteStore`, so an unchanged graph is not routed again.
 * @param graph - The published graph.
 * @returns The placed nodes, the routed edges, the placed subgraphs and the extent of the drawing, ready for the viewer.
 */
export function graphDrawing(graph: Graph): GraphDrawing {
  const store = siteRouteStore();

  return drawingOf(graph, routeSite(graph, routeProblemOf(graph, store), store).result);
}

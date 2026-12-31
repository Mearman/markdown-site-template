import type { DrawnEdge, DrawnNode, DrawnSubgraph } from '../components/GraphMarks';
import type { Graph } from './graph';
import { KIND_BODIES, endOnOutline, outlineOf } from './graph-bodies';
import { withHops } from './graph-hops';
import { labelLines } from './graph-label';
import type { RouteResult } from './graph-route';
import { edgeKey } from './graph-route-check';
import type { RouteNode, RouteSubgraph } from './graph-route-check';
import type { Point } from './routing';

/** Only geometry is reusable. Addresses, labels, outlines and hops come from the current drawing. */
export type GraphGeometry = Omit<RouteResult, 'stats'>;

export interface GraphDrawing {
  readonly edges: readonly DrawnEdge[];
  readonly height: number;
  readonly nodes: readonly DrawnNode[];
  readonly subgraphs: readonly DrawnSubgraph[];
  readonly width: number;
}

/* The renderer extended a perpendicular end into the body. Recover the port on
   the bounding box so a reused route can be checked like any other route. */
function port(node: RouteNode | undefined, end: Point | undefined, next: Point | undefined): Point {
  if (!node || !end || !next) {
    throw new Error('incomplete edge in the server drawing');
  }

  /* A merged group can connect to its own descendants. The end's position
     identifies the face even when the next point lies inside the group. */
  return end.x === next.x
    ? { x: end.x, y: node.y + Math.sign(end.y - node.y) * node.height / 2 }
    : { x: node.x + Math.sign(end.x - node.x) * node.width / 2, y: end.y };
}

/**
 * Reuse a served map without serialising a second copy of its geometry.
 * @param drawing - The map in drawing coordinates, starting at the origin.
 * @returns The boxes and routes before extending ports and adding hops.
 */
export function routingOf(drawing: GraphDrawing): GraphGeometry {
  const nodes = drawing.nodes.map(({ id, height, width, x, y }) => ({ height, id, width, x, y }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const penultimate = -2;
  const subgraphs = drawing.subgraphs.map(({ headerHeight, headerWidth, height, id, node, nodes: children, parent, subgraphs: groups, width, x, y }): RouteSubgraph => ({
    headerHeight, headerWidth, height, id, ...(node === undefined ? {} : { node }), nodes: children,
    ...(parent === undefined ? {} : { parent }), subgraphs: groups, width, x, y,
  }));

  return {
    bounds: { bottom: drawing.height, left: 0, right: drawing.width, top: 0 },
    edges: drawing.edges.map(({ from, points, to }) => ({
      from,
      points: [port(byId.get(from), points[0], points[1]), ...points.slice(1, -1), port(byId.get(to), points.at(-1), points.at(penultimate))],
      to,
    })),
    nodes,
    subgraphs,
  };
}

/* An edge's polyline with each end carried on to the outline of its node's body (`endOnOutline`). */
function onBodies(points: readonly Point[], from: readonly Point[], to: readonly Point[]): readonly Point[] {
  const [start, second] = points;
  const [last, penultimate] = [...points].reverse();
  if (start === undefined || second === undefined || last === undefined || penultimate === undefined) {
    throw new Error('an edge has fewer than two points');
  }

  return [endOnOutline(start, second, from), ...points.slice(1, -1), endOnOutline(last, penultimate, to)];
}

/**
 * A routed graph moved so the drawing's top-left corner is the origin, ready for the viewer, with every edge ending on the outline of its nodes' bodies rather than on the bounding boxes the router keeps clear, every crossing hopped by one of its two edges (`hopsOf`), and placed subgraphs shifted into drawing coordinates.
 * @param graph - The published graph, for each node and subgraph's kind, label and address.
 * @param routed - The router's result for that graph.
 * @returns The placed nodes, the routed edges, the placed subgraphs and the extent of the drawing.
 */
export function drawingOf(
  graph: Graph,
  routed: GraphGeometry,
): GraphDrawing {
  const { bounds } = routed;
  const placed = new Map(routed.nodes.map((node) => [node.id, node] as const));
  const nodes = graph.nodes.map((item): DrawnNode => {
    const at = placed.get(item.id);
    if (at === undefined) {
      throw new Error(`the router returned no box for ${item.id}`);
    }

    return { height: at.height, id: item.id, kind: item.kind, label: item.label, lines: labelLines(item), url: item.url, width: at.width, x: at.x - bounds.left, y: at.y - bounds.top };
  });
  const subgraphMeta = new Map(graph.subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
  const subgraphs = routed.subgraphs.map((subgraph): DrawnSubgraph => {
    const meta = subgraphMeta.get(subgraph.id);
    if (meta === undefined) {
      throw new Error(`the router returned unknown subgraph ${subgraph.id}`);
    }

    return {
      headerHeight: subgraph.headerHeight,
      headerWidth: subgraph.headerWidth,
      height: subgraph.height,
      id: subgraph.id,
      label: meta.label,
      ...(subgraph.node === undefined ? {} : { node: subgraph.node }),
      nodes: subgraph.nodes,
      ...(subgraph.parent === undefined ? {} : { parent: subgraph.parent }),
      subgraphs: subgraph.subgraphs,
      url: meta.url,
      width: subgraph.width,
      x: subgraph.x - bounds.left,
      y: subgraph.y - bounds.top,
    };
  });
  const mergedNodes = new Set(subgraphs.flatMap((subgraph) => (subgraph.node === undefined ? [] : [subgraph.node])));
  const outlines = new Map(nodes.map((item) => [item.id, outlineOf(mergedNodes.has(item.id) ? 'rounded' : KIND_BODIES[item.kind].outline, item)] as const));
  const outline = (id: string): readonly Point[] => {
    const found = outlines.get(id);
    if (found === undefined) {
      throw new Error(`an edge ends at ${id}, which is not in the graph`);
    }

    return found;
  };

  const lines = routed.edges.map((edge) => ({ from: edge.from, id: edgeKey(edge), points: onBodies(edge.points.map((point) => ({ x: point.x - bounds.left, y: point.y - bounds.top })), outline(edge.from), outline(edge.to)), to: edge.to }));

  return {
    edges: withHops(lines),
    height: bounds.bottom - bounds.top,
    nodes,
    subgraphs,
    width: bounds.right - bounds.left,
  };
}

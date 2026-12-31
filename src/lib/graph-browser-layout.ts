import type { Graph, GraphSubgraph } from './graph';
import { fanRoutes, groupFans, translate } from './graph-browser-fans';
import type { Cluster, Fan } from './graph-browser-fans';
import { positionInBrowser } from './graph-browser-position';
import { layoutCompound } from './graph-compound';
import type { GraphGeometry } from './graph-drawing-view';
import type { ForceNode } from './graph-force';
import { nodeSize } from './graph-label';
import { boxOf, pairKey } from './graph-route-check';
import type { RouteEdge, RouteNode, RouteSubgraph } from './graph-route-check';
import { GRID_PITCH, OUTER_TRACKS } from './graph-route-grid';
import type { Point } from './routing';

const GAP_TRACKS = 14;
const GAP = GAP_TRACKS * GRID_PITCH;
export { GAP as BUNDLE_GAP };
const FAN_GAP = 2 * GAP;
const MARGIN_TRACKS = 24;
const snap = (value: number): number => Math.round(value / GRID_PITCH) * GRID_PITCH;

export interface BrowserProblem {
  readonly nodes: readonly ForceNode[];
  readonly edges: readonly RouteEdge[];
  readonly groups: readonly GraphSubgraph[];
  readonly neighbours: ReadonlyMap<string, readonly string[]>;
  readonly pairs: ReadonlyMap<string, RouteEdge>;
}

/* A parent-first tree also gives a finite upper bound on recursion in both
   layout passes. Check references before following any of them. */
function checkHierarchy(groups: readonly GraphSubgraph[], ids: ReadonlySet<string>): void {
  const owners = new Map<string, string>();
  const seen = new Set(ids);
  for (const group of groups) {
    if (seen.has(group.id) || group.parent !== owners.get(group.id)) {
      throw new Error(`invalid graph group ${group.id}`);
    }
    seen.add(group.id);
    const members = group.node === undefined ? group.nodes : [group.node, ...group.nodes];
    for (const id of members) {
      if (!ids.has(id) || owners.has(id)) {
        throw new Error(`invalid group member ${id}`);
      }
      owners.set(id, group.id);
    }
    for (const id of group.subgraphs) {
      if (seen.has(id) || owners.has(id)) {
        throw new Error(`invalid child group ${id}`);
      }
      owners.set(id, group.id);
    }
  }
  for (const id of owners.keys()) {
    if (!seen.has(id)) {
      throw new Error(`missing graph item ${id}`);
    }
  }
}

/**
 * Validate every current label and port demand, including on a cache hit.
 * @param graph - Public graph data supplied by the site.
 * @returns Geometry inputs, with one edge per unordered pair of nodes.
 */
export function browserProblem(graph: Graph): BrowserProblem {
  const pairs = new Map<string, RouteEdge>();
  const neighbours = new Map(graph.nodes.map(({ id }) => [id, new Array<string>()]));
  if (neighbours.size !== graph.nodes.length) {
    throw new Error('duplicate graph node');
  }
  checkHierarchy(graph.subgraphs, new Set(neighbours.keys()));
  for (const { from, to } of graph.edges) {
    const pair = pairKey({ from, to });
    if (pairs.has(pair)) {
      continue;
    }
    const a = neighbours.get(from);
    const b = neighbours.get(to);
    if (!a || !b || from === to) {
      throw new Error(`invalid graph endpoints ${pair}`);
    }
    a.push(to);
    b.push(from);
    pairs.set(pair, { from, to });
  }
  const nodes = graph.nodes.map((node) => ({ id: node.id, ...nodeSize(node, neighbours.get(node.id)?.length ?? 0) }));

  return { edges: [...pairs.values()], groups: graph.subgraphs, neighbours, nodes, pairs };
}

function extent(cluster: Cluster, radius = 0): { left: number; right: number; top: number; bottom: number } {
  const boxes = [...cluster.nodes, ...cluster.subgraphs].map((item) => boxOf(item));

  return {
    bottom: Math.max(0, ...boxes.map(({ bottom }) => bottom)),
    left: Math.min(-radius, ...boxes.map(({ left }) => left)),
    right: Math.max(radius, ...boxes.map(({ right }) => right)),
    top: Math.min(0, ...boxes.map(({ top }) => top)),
  };
}

function appendFans(core: Cluster, fans: readonly Fan[], extra: readonly ForceNode[]): {
  nodes: RouteNode[];
  subgraphs: RouteSubgraph[];
  locations: Map<Fan, Point>;
} {
  const anchor = core.subgraphs[0];
  const orient = <T extends Point>(item: T): T => anchor && anchor.x > 0 ? { ...item, x: -item.x } : item;
  const nodes = core.nodes.map(orient);
  const subgraphs = core.subgraphs.map(orient);
  const bounds = extent({ nodes, subgraphs });
  const locations = new Map<Fan, Point>();
  const y = snap(anchor?.y ?? 0);
  // A tall group can occupy just one side. Include the hub itself in the span.
  const spans = fans.map((fan) => ({ fan, limits: extent(fan, fan.centre.width / 2) }));
  let left = spans.reduce((x, { limits }) => x - (limits.right - limits.left + FAN_GAP), bounds.left);
  let channel: number | undefined;
  for (const { fan, limits } of spans) {
    const x = snap(left - limits.left);
    if (locations.size === 1) {
      channel = left - FAN_GAP / 2;
    }
    locations.set(fan, { x, y });
    nodes.push({ ...fan.centre, x, y }, ...fan.nodes.map((node) => translate(node, x, y)));
    subgraphs.push(...fan.subgraphs.map((group) => translate(group, x, y)));
    left = x + limits.right + FAN_GAP;
  }

  /* Shared tags have no springs in the core. Use both sides of the centre
     line so two tags fit in the channel without pushing the hubs apart. */
  const outside = extent({ nodes, subgraphs });
  let cursor = outside.left;
  const columns = Math.ceil(extra.length / 2);
  for (const [index, item] of extra.entries()) {
    const spacing = 2 * item.width;
    const column = Math.floor(index / 2) - (columns - 1) / 2;
    const x = snap((channel ?? 0) + column * spacing);
    const point = { ...item, x, y: y + (index % 2 === 0 ? item.width : -item.width) };
    const overlaps = (other: RouteNode): boolean => Math.abs(point.x - other.x) < (other.width + point.width + GAP) / 2 && Math.abs(point.y - other.y) < (other.height + point.height + GAP) / 2;
    if (channel !== undefined && !nodes.some(overlaps) && !subgraphs.some(overlaps)) {
      nodes.push(point);
    } else {
      nodes.push({ ...item, x: cursor + item.width / 2, y: outside.top - GAP - item.height / 2 });
      cursor += item.width + GAP;
    }
  }

  return { locations, nodes, subgraphs };
}

/**
 * Place a graph without a server drawing. Analytically route the bundles at
 * hubs, then leave all other pairs for the obstacle-aware search.
 * @param problem - Validated geometry inputs.
 * @returns The placement and any completed fan routes.
 */
export function placeBrowserGraph(problem: BrowserProblem): GraphGeometry {
  const { nodes, edges, groups, neighbours, pairs } = problem;
  const { fans, grouped, taken } = groupFans(nodes, groups, neighbours);
  const remaining = edges.filter(({ from, to }) => !taken.has(from) && !taken.has(to));
  const linked = new Set([...grouped.keys(), ...remaining.flatMap(({ from, to }) => [from, to])]);
  const free = nodes.filter((node) => !taken.has(node.id));
  const core = layoutCompound(free.filter((node) => linked.has(node.id)), remaining, groups.filter((group) => !taken.has(group.id)), { gap: GAP, position: positionInBrowser });
  const placed = appendFans(core, fans, free.filter((node) => !linked.has(node.id)));
  const bounds = extent(placed);
  const margin = GRID_PITCH * (fans.length ? MARGIN_TRACKS : OUTER_TRACKS);
  const x = margin - bounds.left;
  const y = margin - bounds.top;

  return {
    bounds: { bottom: bounds.bottom + y + margin, left: 0, right: bounds.right + x + margin, top: 0 },
    edges: [...placed.locations].flatMap(([fan, hub]) => fanRoutes(fan, translate(hub, x, y), pairs)),
    nodes: placed.nodes.map((node) => translate(node, x, y)),
    subgraphs: placed.subgraphs.map((group) => translate(group, x, y)),
  };
}

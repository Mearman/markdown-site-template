import type { BrowserProblem } from './graph-browser-layout';
import { headerWidthOf, SUBGRAPH_HEADER_HEIGHT } from './graph-compound';
import type { GraphGeometry } from './graph-drawing-view';
import type { ForceNode } from './graph-force';
import { detourBound } from './graph-route';
import { boxOf, checkRoutes, checkSharedGrid, checkSubgraphs, pairKey, polylineLength, segmentsOf } from './graph-route-check';
import type { RouteNode, RouteSubgraph, RoutedEdge } from './graph-route-check';
import { GRID_PITCH, OUTER_TRACKS } from './graph-route-grid';
import { TOUCH, segmentHitsRect } from './routing';

const MARGIN = GRID_PITCH * OUTER_TRACKS;
const EXTRA_TRACKS = 6;
const MAX_RINGS = 12;
const MAX_PITCHES_PER_ITEM = 256;

const same = (one: readonly string[], two: readonly string[]): boolean => one.length === two.length && one.every((id, i) => id === two[i]);

function sameGroups({ groups }: BrowserProblem, saved: readonly RouteSubgraph[]): boolean {
  if (groups.length !== saved.length) {
    return false;
  }
  const boxes = new Map(saved.map((box) => [box.id, box]));

  return groups.every((group) => {
    const box = boxes.get(group.id);

    return box !== undefined && group.parent === box.parent && group.node === box.node && same(group.nodes, box.nodes)
      && same(group.subgraphs, box.subgraphs) && box.headerHeight === SUBGRAPH_HEADER_HEIGHT && box.headerWidth === headerWidthOf(group.label);
  });
}

/* A new free node can occupy a clear patch near a neighbour without
   disturbing any existing paths. Keep the grid origin fixed. */
function insert(node: ForceNode, neighbours: readonly string[], layout: GraphGeometry): RouteNode {
  const { nodes, edges, subgraphs, bounds } = layout;
  const anchor = nodes.find(({ id }) => neighbours.includes(id));
  const gap = GRID_PITCH * EXTRA_TRACKS;
  const fallback = { ...node, x: Math.ceil(bounds.right / GRID_PITCH) * GRID_PITCH + gap + node.width / 2, y: anchor?.y ?? gap + node.height / 2 };
  if (!anchor) {
    return fallback;
  }
  const boxes = [...nodes, ...subgraphs];
  const lines = edges.flatMap(({ points }) => segmentsOf(points));
  const available = (at: RouteNode): boolean => {
    const space = boxOf(at, gap);
    if (space.left < 0 || space.top < 0 || boxes.some((other) => Math.abs(at.x - other.x) < gap + (at.width + other.width) / 2 && Math.abs(at.y - other.y) < gap + (at.height + other.height) / 2)) {
      return false;
    }
    const box = boxOf(at, GRID_PITCH);

    return !lines.some(([a, b]) => segmentHitsRect(a, b, box));
  };
  for (let ring = 0; ring < MAX_RINGS; ring += 1) {
    const dx = (node.width + anchor.width) / 2 + (ring + 1) * gap;
    const dy = (node.height + anchor.height) / 2 + (ring + 1) * gap;
    for (const side of [-1, 1]) {
      for (const offset of [0, -1, 1]) {
        const row = { ...node, x: anchor.x + offset * dx, y: anchor.y + side * dy };
        if (available(row)) {
          return row;
        }
        const column = { ...node, x: anchor.x + side * dx, y: anchor.y + offset * dy };
        if (available(column)) {
          return column;
        }
      }
    }
  }

  return fallback;
}

function gridBox(node: RouteNode, { bounds }: GraphGeometry): boolean {
  const { left, right, top, bottom } = boxOf(node);

  return left >= 0 && top >= 0 && right <= bounds.right && bottom <= bounds.bottom && [left, right, top, bottom].every((value) => value % GRID_PITCH === 0);
}

/** The right and bottom limits of a drawing, whose left and top are zero. */
export interface Limits {
  readonly right: number;
  readonly bottom: number;
}

/**
 * The drawing bounds grown so every point of a route lies inside them with
 * the outer tracks to spare. The search may leave the placement box to go
 * round a busy group, so a drawing's bounds are only final once its routes
 * are in.
 * @param bounds - The current right and bottom limits.
 * @param points - The vertices of one route.
 * @returns The limits, unchanged where every point already fits.
 */
export function widenedBounds(bounds: Limits, points: readonly Readonly<{ x: number; y: number }>[]): Limits {
  const include = (limit: number, value: number): number => value <= limit - GRID_PITCH
    ? limit : (Math.ceil(value / GRID_PITCH) + OUTER_TRACKS) * GRID_PITCH;

  return {
    bottom: points.reduce((limit, point) => include(limit, point.y), bounds.bottom),
    right: points.reduce((limit, point) => include(limit, point.x), bounds.right),
  };
}

/**
 * Verify a complete drawing or resumable prefix before use. Check the same
 * geometry limits as the build, including each edge's detour bound.
 * @param layout - Candidate in drawing coordinates.
 * @param walls - The groups its routes were laid round. A folded map draws those smaller or not at all, so pass the whole map's.
 * @returns Whether the graph can be reused or displayed.
 */
export function validGeometry(layout: GraphGeometry, walls: readonly RouteSubgraph[] = layout.subgraphs): boolean {
  const { nodes, edges, subgraphs, bounds } = layout;
  const limit = Math.max(1, nodes.length + subgraphs.length) * MAX_PITCHES_PER_ITEM * GRID_PITCH;
  if (bounds.left !== 0 || bounds.top !== 0 || bounds.right > limit || bounds.bottom > limit || ![...nodes, ...subgraphs].every((node) => gridBox(node, layout))) {
    return false;
  }
  const merged = new Set(subgraphs.map((item) => item.node));
  const ordinary = nodes.filter((node) => !merged.has(node.id));
  for (const [i, a] of ordinary.entries()) {
    if (ordinary.slice(i + 1).some((b) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 + GRID_PITCH && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + GRID_PITCH)) {
      return false;
    }
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length || checkSubgraphs(nodes, subgraphs).length) {
    return false;
  }
  const ports = new Set<string>();
  for (const edge of edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to || polylineLength(edge.points) > detourBound(from, to, walls) + TOUCH
      || edge.points.some(({ x, y }) => !(x >= 0 && y >= 0 && x <= bounds.right && y <= bounds.bottom))) {
      return false;
    }
    for (const p of [edge.points[0], edge.points.at(-1)]) {
      if (!p) {
        return false;
      }
      const port = `${String(p.x)},${String(p.y)}`;
      if (ports.has(port)) {
        return false;
      }
      ports.add(port);
    }
  }

  return !checkSharedGrid(edges, GRID_PITCH).length && !checkRoutes(nodes, edges, subgraphs).length;
}

/**
 * Preserve unchanged boxes and paths, dropping deleted links and reversing
 * edges if the first reference to their pair now points the other way.
 * @param problem - Current sizes, hierarchy and topology.
 * @param saved - A server layout or a browser checkpoint.
 * @returns Compatible work, or undefined if a fresh placement is needed.
 */
export function reuseGeometry(problem: BrowserProblem, saved: GraphGeometry): GraphGeometry | undefined {
  if (!sameGroups(problem, saved.subgraphs)) {
    return undefined;
  }
  const current = new Map(problem.nodes.map((node) => [node.id, node]));
  const merged = new Map(saved.subgraphs.map((group) => [group.node, group]));
  const nodes = saved.nodes.filter((item) => current.has(item.id));
  const retained = new Set(nodes.map((node) => node.id));
  if (!nodes.length || retained.size !== nodes.length || nodes.some((node) => {
    const size = merged.get(node.id) ?? current.get(node.id);

    return size?.width !== node.width || size.height !== node.height;
  })) {
    return undefined;
  }
  const edges: RoutedEdge[] = [];
  for (const edge of saved.edges) {
    const link = problem.pairs.get(pairKey(edge));
    if (link && retained.has(link.from) && retained.has(link.to)) {
      edges.push(link.from === edge.from ? edge : { ...link, points: [...edge.points].reverse() });
    }
  }
  const bounds = { ...saved.bounds };
  const result = { bounds, edges, nodes, subgraphs: saved.subgraphs };
  if (!validGeometry(result)) {
    return undefined;
  }
  for (const node of problem.nodes) {
    if (!retained.has(node.id)) {
      const added = insert(node, problem.neighbours.get(node.id) ?? [], result);
      nodes.push(added);
      bounds.right = Math.max(bounds.right, added.x + added.width / 2 + MARGIN);
      bounds.bottom = Math.max(bounds.bottom, added.y + added.height / 2 + MARGIN);
    }
  }

  return result;
}

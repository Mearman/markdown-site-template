import type { RouteNode, RouteSubgraph } from './graph-route-check';
import { segmentHitsRect } from './routing';
import type { Point, Rect } from './routing';

/* Subgraph geometry on the router's grid (graph-route.ts): the header boxes every edge keeps clear of, the box of each subgraph that edges unrelated to it keep out of, and which nodes are merged onto a subgraph's box. All boxes here are in grid units relative to the grid's origin. */

const PITCH = 14;
const CLEARANCE_PX = 10;
const CLEARANCE_U = CLEARANCE_PX / PITCH;
const PAD = 1e-5;
const EPS = 1e-6;
const FAM_H = 0;
const FAM_V = 2;
const NONE = -1;
const TWO = 2;

const RAY_BIT = 20;

/** A segment's subgraph code carries this bit when the subgraph is merged onto a node and the segment runs straight out of one of that node's ports, so an edge ending at the node may use it without the subgraph being open to the edge. */
export const RAY_FLAG = 1 << RAY_BIT;

/** The mask of the subgraph index in a segment's subgraph code. */
export const INDEX_MASK = RAY_FLAG - 1;

/** One subgraph's box on the grid. */
export interface GridRegion {
  readonly box: Rect;
  readonly index: number;
  /* The index of the node merged onto the subgraph, or NONE. */
  readonly node: number;
  /* The index of the enclosing subgraph, or NONE. */
  readonly parent: number;
}

/** Everything the grid builder needs about subgraphs. */
export interface SubgraphLayout {
  /* The box of each subgraph's header label. */
  readonly headers: readonly Rect[];
  /* Per node, whether it is merged onto a subgraph. */
  readonly merged: readonly boolean[];
  /* Per node, the index of the subgraph it is merged onto, or NONE. */
  readonly nodeSubgraph: readonly number[];
  /* Per node, the indices of its enclosing subgraphs, innermost first. */
  readonly nodeAncestors: readonly (readonly number[])[];
  readonly regions: readonly GridRegion[];
}

/** The layout of a graph without subgraphs. */
export const NO_SUBGRAPHS: SubgraphLayout = { headers: [], merged: [], nodeAncestors: [], nodeSubgraph: [], regions: [] };

/** A segment's family, its span along its line and one end. */
interface RaySegment {
  readonly family: number;
  readonly s0: number;
  readonly s1: number;
  readonly x0: number;
  readonly y0: number;
}

/** A segment's end points, its family and its span along its line. */
interface RegionSegment {
  readonly a: Point;
  readonly b: Point;
  readonly family: number;
  readonly s0: number;
  readonly s1: number;
}

/** The grid's top-left corner in grid units. */
interface GridOrigin {
  readonly left: number;
  readonly top: number;
}

/**
 * Whether a segment runs on the straight ray out of a side of `box`, within the node clearance of it, which is where an edge ending at the box runs.
 * @param seg - The segment's family, its span along the line and one end.
 * @param box - The box whose side rays are tested.
 * @returns True when the segment is on such a ray.
 */
export function isOnBoxPortRay(seg: RaySegment, box: Rect): boolean {
  const reach = CLEARANCE_U + PAD;
  if (seg.family === FAM_H && seg.y0 > box.top + EPS && seg.y0 < box.bottom - EPS) {
    return (seg.s0 >= box.right - EPS && seg.s0 <= box.right + reach) || (seg.s1 <= box.left + EPS && seg.s1 >= box.left - reach);
  }
  if (seg.family === FAM_V && seg.x0 > box.left + EPS && seg.x0 < box.right - EPS) {
    return (seg.s0 >= box.bottom - EPS && seg.s0 <= box.bottom + reach) || (seg.s1 <= box.top + EPS && seg.s1 >= box.top - reach);
  }

  return false;
}

function grow(box: Rect): Rect {
  const by = CLEARANCE_U + PAD;

  return { bottom: box.bottom + by, left: box.left - by, right: box.right + by, top: box.top - by };
}

/**
 * Whether subgraph `outer` encloses subgraph `inner`, through any number of parents.
 * @param parents - Per subgraph, its parent's index or NONE.
 * @param outer - The enclosing candidate.
 * @param inner - The enclosed candidate.
 * @returns True when `outer` is a strict ancestor of `inner`.
 */
function encloses(parents: readonly number[], outer: number, inner: number): boolean {
  let at = parents[inner] ?? NONE;
  for (let steps = 0; at !== NONE && steps < parents.length; steps += 1) {
    if (at === outer) {
      return true;
    }
    at = parents[at] ?? NONE;
  }

  return false;
}

/**
 * Lists the subgraph boxes a segment comes within the clearance of, keeping only the innermost of nested ones: an edge may use the segment when every one of them is open to it, and the open subgraphs include every ancestor of an open one.
 * @param segment - The segment's end points, its family and its span along its line.
 * @param layout - The subgraphs on the grid.
 * @returns The codes of the innermost subgraphs, each with `RAY_FLAG` when the segment is on a port ray of the subgraph's merged node.
 */
export function regionCodes(segment: RegionSegment, layout: SubgraphLayout & { readonly parents: readonly number[]; readonly nodeBoxes: readonly Rect[] }): readonly number[] {
  const { a, b, family, s0, s1 } = segment;
  const hits: { readonly code: number; readonly index: number }[] = [];
  for (const region of layout.regions) {
    if (!segmentHitsRect(a, b, grow(region.box))) {
      continue;
    }
    const nodeBox = region.node === NONE ? undefined : layout.nodeBoxes[region.node];
    const onRay = nodeBox !== undefined && !segmentHitsRect(a, b, nodeBox) && isOnBoxPortRay({ family, s0, s1, x0: a.x, y0: a.y }, nodeBox);
    hits.push({ code: onRay ? region.index | RAY_FLAG : region.index, index: region.index });
  }

  return hits.filter((hit) => !hits.some((other) => encloses(layout.parents, hit.index, other.index))).map((hit) => hit.code);
}

/**
 * Builds the subgraph layout on a grid whose origin is at `left`, `top` in grid units.
 * @param nodes - The snapped nodes.
 * @param subgraphs - The snapped subgraphs.
 * @param origin - The grid's top-left corner in grid units.
 * @returns Headers, regions and per-node memberships.
 */
export function buildSubgraphLayout(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[], origin: GridOrigin): SubgraphLayout {
  const index = new Map(subgraphs.map((subgraph, at) => [subgraph.id, at] as const));
  const nodeIndex = new Map(nodes.map((node, at) => [node.id, at] as const));
  const toGrid = (centre: number, size: number, base: number): readonly [number, number] => [(centre - size / TWO) / PITCH - base, (centre + size / TWO) / PITCH - base];
  const regions: GridRegion[] = subgraphs.map((subgraph, at) => {
    const [left, right] = toGrid(subgraph.x, subgraph.width, origin.left);
    const [top, bottom] = toGrid(subgraph.y, subgraph.height, origin.top);

    return { box: { bottom, left, right, top }, index: at, node: subgraph.node === undefined ? NONE : (nodeIndex.get(subgraph.node) ?? NONE), parent: subgraph.parent === undefined ? NONE : (index.get(subgraph.parent) ?? NONE) };
  });
  const headers = subgraphs.map((subgraph, at): Rect => {
    const box = regions[at]?.box ?? { bottom: 0, left: 0, right: 0, top: 0 };

    return { bottom: box.top + subgraph.headerHeight / PITCH, left: box.left, right: box.left + subgraph.headerWidth / PITCH, top: box.top };
  });
  const merged = nodes.map(() => false);
  const nodeSubgraph = nodes.map(() => NONE);
  const parentOf = new Map<number, number>();
  subgraphs.forEach((subgraph, at) => {
    for (const id of subgraph.nodes) {
      parentOf.set(nodeIndex.get(id) ?? NONE, at);
    }
    const mergedAt = subgraph.node === undefined ? undefined : nodeIndex.get(subgraph.node);
    if (mergedAt !== undefined) {
      merged[mergedAt] = true;
      nodeSubgraph[mergedAt] = at;
      parentOf.set(mergedAt, regions[at]?.parent ?? NONE);
    }
  });
  const parents = regions.map((region) => region.parent);
  const nodeAncestors = nodes.map((_, at): readonly number[] => {
    const chain: number[] = [];
    for (let current = parentOf.get(at) ?? NONE; current !== NONE && chain.length < subgraphs.length; current = parents[current] ?? NONE) {
      chain.push(current);
    }

    return chain;
  });

  return { headers, merged, nodeAncestors, nodeSubgraph, regions };
}

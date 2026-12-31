import { NONE } from './graph-route-grid';
import type { Grid } from './graph-route-grid';
import { INDEX_MASK, RAY_FLAG } from './graph-route-subgraph';

/** The two nodes an edge joins and the subgraphs it may enter: those enclosing either node, and a merged node's own subgraph when the other node is inside it. */
export interface Ends {
  readonly allowed: Uint8Array;
  readonly from: number;
  readonly to: number;
}

/**
 * Marks every subgraph an edge between two nodes may enter or come within the clearance of: those enclosing either node.
 * @param grid - The routing grid.
 * @param from - Index of the first node.
 * @param to - Index of the second node.
 * @returns A byte per subgraph, 1 when open to the edge.
 */
export function allowedSubgraphs(grid: Grid, from: number, to: number): Uint8Array {
  const allowed = new Uint8Array(grid.subgraphParents.length);
  for (const node of [from, to]) {
    for (const index of grid.nodeAncestors[node] ?? []) {
      allowed[index] = 1;
    }
  }

  return allowed;
}

function regionOpen(grid: Grid, code: number, ends: Ends): boolean {
  if (code === NONE) {
    return true;
  }
  const index = code & INDEX_MASK;
  if (ends.allowed[index] === 1) {
    return true;
  }
  if ((code & RAY_FLAG) === 0) {
    return false;
  }
  const node = grid.sgNode[index] ?? NONE;

  return node === ends.from || node === ends.to;
}

/**
 * Whether both subgraph codes of a segment are open to the edge.
 * @param grid - The routing grid.
 * @param segIdx - The segment's index.
 * @param ends - The edge's ends and the subgraphs open to it.
 * @returns True when the edge may run on the segment as far as subgraphs go.
 */
export function segmentRegionsOpen(grid: Grid, segIdx: number, ends: Ends): boolean {
  return !grid.hasSubgraphs || (regionOpen(grid, grid.segRegionA[segIdx] ?? NONE, ends) && regionOpen(grid, grid.segRegionB[segIdx] ?? NONE, ends));
}

export function segmentTraversable(grid: Grid, segIdx: number, ends: Ends): boolean {
  const { from, to } = ends;
  if ((grid.segBlocked[segIdx] ?? 1) !== 0) {
    return false;
  }
  if (!segmentRegionsOpen(grid, segIdx, ends)) {
    return false;
  }
  const boxA = grid.segPortBoxA[segIdx] ?? NONE;
  if (boxA !== NONE && boxA !== from && boxA !== to) {
    return false;
  }
  const boxB = grid.segPortBoxB[segIdx] ?? NONE;

  return boxB === NONE || boxB === from || boxB === to;
}

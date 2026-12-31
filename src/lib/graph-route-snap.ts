import { GRID_PITCH } from './graph-route-grid';
import type { RouteNode, RouteSubgraph } from './graph-route-check';

const HALF_DIVISOR = 2;

const snapAxis = (centre: number, size: number): number => Math.round((centre - size / HALF_DIVISOR) / GRID_PITCH) * GRID_PITCH + size / HALF_DIVISOR;

/**
 * Snaps a node so its sides fall on grid lines and verifies its dimensions are pitch multiples of at least two pitches.
 * @param node - Input route node.
 * @returns Snapped node copy.
 */
export function snap(node: RouteNode): RouteNode {
  for (const [name, size] of [['width', node.width], ['height', node.height]] as const) {
    if (!Number.isInteger(size / GRID_PITCH) || size < HALF_DIVISOR * GRID_PITCH) {
      throw new Error(`the node ${node.id} has a ${name} of ${String(size)}, which is not a positive multiple of the grid pitch ${String(GRID_PITCH)} of at least two pitches`);
    }
  }

  return { ...node, x: snapAxis(node.x, node.width), y: snapAxis(node.y, node.height) };
}

/**
 * Validates a subgraph's grid dimensions and snaps its centre to the routing grid.
 * @param subgraph - The subgraph to snap.
 * @returns The grid-snapped subgraph.
 * @throws Error - when any box or header dimension is not a valid multiple of `GRID_PITCH`.
 */
export function snapSubgraph(subgraph: RouteSubgraph): RouteSubgraph {
  for (const [name, size] of [['width', subgraph.width], ['height', subgraph.height]] as const) {
    if (!Number.isInteger(size / GRID_PITCH) || size < HALF_DIVISOR * GRID_PITCH) {
      throw new Error(`the subgraph ${subgraph.id} has a ${name} of ${String(size)}, which is not a positive multiple of the grid pitch ${String(GRID_PITCH)} of at least two pitches`);
    }
  }
  for (const [name, size] of [['headerWidth', subgraph.headerWidth], ['headerHeight', subgraph.headerHeight]] as const) {
    if (!Number.isInteger(size / GRID_PITCH) || size <= 0) {
      throw new Error(`the subgraph ${subgraph.id} has a ${name} of ${String(size)}, which is not a positive multiple of the grid pitch ${String(GRID_PITCH)}`);
    }
  }

  return { ...subgraph, x: snapAxis(subgraph.x, subgraph.width), y: snapAxis(subgraph.y, subgraph.height) };
}

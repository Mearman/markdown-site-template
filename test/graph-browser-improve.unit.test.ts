import { describe, expect, it } from 'vitest';

import { improveRoutes } from '../src/lib/graph-browser-improve';
import { routeMissing } from '../src/lib/graph-browser-route';
import type { GraphGeometry } from '../src/lib/graph-drawing-view';
import { NODE_SIZES } from '../src/lib/graph-label';
import { checkRoutes, checkSharedGrid, countCrossings } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';

/* A hub, n0, with six neighbours and two links among them. The ray search places each link once, so on this layout it leaves one crossing at a port that another link then holds. The positions were found by routing seeded random layouts of this shape and keeping one where the greedy drawing has a crossing that rerouting removes. */
const nodes = [
  { id: 'n0', x: 1526, y: 868 },
  { id: 'n1', x: 1526, y: 420 },
  { id: 'n2', x: 1330, y: 308 },
  { id: 'n3', x: 1134, y: 308 },
  { id: 'n4', x: 546, y: 868 },
  { id: 'n5', x: 742, y: 644 },
  { id: 'n6', x: 742, y: 868 },
].map((node) => ({ ...NODE_SIZES.tag, ...node }));
const edges = [
  ...nodes.slice(1).map(({ id }) => ({ from: 'n0', to: id })),
  { from: 'n1', to: 'n3' },
  { from: 'n2', to: 'n5' },
];
const options = { alternatives: 1400, bend: 7, budget: 2400, crossing: 36, distance: 1.1 };
const empty: GraphGeometry = { bounds: { bottom: 1500, left: 0, right: 2000, top: 0 }, edges: [], nodes, subgraphs: [] };
const greedy = [...routeMissing(empty, edges, options)];
const placement = { ...empty, edges: greedy };
const crossings = (routes: readonly { readonly points: readonly { readonly x: number; readonly y: number }[] }[]): number => countCrossings(routes.map(({ points }) => points));

describe('improving routed links', () => {
  it('starts from a greedy drawing with a crossing', () => {
    expect(crossings(greedy)).toBeGreaterThan(0);
  });

  it('routes the crossing links again, removing the crossing and keeping the drawing valid', () => {
    const improved = improveRoutes(placement, options);
    expect(crossings(improved)).toBeLessThan(crossings(greedy));
    expect(improved.map(({ from, to }) => ({ from, to }))).toEqual(greedy.map(({ from, to }) => ({ from, to })));
    expect(checkRoutes(nodes, improved)).toEqual([]);
    expect(checkSharedGrid(improved, GRID_PITCH)).toEqual([]);
  });

  it('leaves a drawing with no crossings as it is', () => {
    const improved = improveRoutes(placement, options);
    expect(crossings(improved)).toBe(0);
    expect(improveRoutes({ ...placement, edges: improved }, options)).toEqual(improved);
  });
});

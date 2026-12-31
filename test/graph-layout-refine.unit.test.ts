import { describe, expect, it } from 'vitest';

import { BOX_HEIGHT, BOX_WIDTH } from '../src/lib/graph-force';
import { placeAndRoute, refineLayout } from '../src/lib/graph-layout-refine';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { checkRoutes, countCrossings } from '../src/lib/graph-route-check';
import type { RouteEdge, RouteNode } from '../src/lib/graph-route-check';

/* A site-sized box at a place given in grid pitches. */
const box = (id: string, at: { readonly x: number; readonly y: number }): RouteNode => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH, x: at.x * GRID_PITCH, y: at.y * GRID_PITCH });

const PITCHES = { channel: 5, wide: 12, touching: 7 };
const GAP = { channel: PITCHES.channel * GRID_PITCH, wide: PITCHES.wide * GRID_PITCH };

/* Two edges whose straight lines cross: a to b and c to d, the ends at the corners of a square. */
const square = { far: 40, near: 0 };
const crossed: readonly RouteNode[] = [box('a', { x: square.near, y: square.near }), box('b', { x: square.far, y: square.far }), box('c', { x: square.far, y: square.near }), box('d', { x: square.near, y: square.far })];
const crossedEdges: readonly RouteEdge[] = [
  { from: 'a', to: 'b' },
  { from: 'c', to: 'd' },
];

function straightCrossings(nodes: readonly RouteNode[], edges: readonly RouteEdge[]): number {
  const at = new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y }]));

  return countCrossings(edges.map((edge) => [at.get(edge.from), at.get(edge.to)].filter((point) => point !== undefined)));
}

/* Whether every pair of boxes keeps `gap` apart on the axis that separates them. */
function keepsGap(nodes: readonly RouteNode[], gap: number): boolean {
  return nodes.every((one, index) => nodes.slice(index + 1).every((two) => Math.abs(one.x - two.x) >= (one.width + two.width) / 2 + gap || Math.abs(one.y - two.y) >= (one.height + two.height) / 2 + gap));
}

describe('refineLayout', () => {
  it('uncrosses two edges whose straight lines cross, keeping every node on the grid and the gap between boxes', () => {
    const refined = refineLayout(crossed, crossedEdges, GAP.channel);

    expect(refined.before.crossings).toBe(1);
    expect(refined.after.crossings).toBe(0);
    expect(straightCrossings(refined.nodes, crossedEdges)).toBe(0);
    expect(refined.nodes.every((node) => Number.isInteger(node.x / GRID_PITCH) && Number.isInteger(node.y / GRID_PITCH))).toBe(true);
    expect(keepsGap(refined.nodes, GAP.channel)).toBe(true);
  });

  it('moves a node towards the centroid of its neighbours without adding a crossing or lengthening the edges', () => {
    /* m hangs well below the middle of a and b, which are joined to it and nothing else: the centroid of its neighbours is the midpoint of a and b. */
    const hung = [box('a', { x: 0, y: 0 }), box('b', { x: 60, y: 0 }), box('m', { x: 8, y: 40 })];
    const edges: readonly RouteEdge[] = [
      { from: 'a', to: 'm' },
      { from: 'b', to: 'm' },
    ];
    const refined = refineLayout(hung, edges, GAP.channel);
    const distance = (nodes: readonly RouteNode[]): number => {
      const at = new Map(nodes.map((node) => [node.id, node]));
      const [a, b, m] = [at.get('a'), at.get('b'), at.get('m')];

      return a === undefined || b === undefined || m === undefined ? Number.NaN : Math.hypot(m.x - (a.x + b.x) / 2, m.y - (a.y + b.y) / 2);
    };

    expect(refined.after.crossings).toBeLessThanOrEqual(refined.before.crossings);
    expect(refined.after.length).toBeLessThanOrEqual(refined.before.length);
    expect(distance(refined.nodes)).toBeLessThan(distance(hung));
  });

  it('gives the same places whatever order the nodes and edges come in', () => {
    const forward = refineLayout(crossed, crossedEdges, GAP.channel);
    const reversed = refineLayout([...crossed].reverse(), [...crossedEdges].reverse(), GAP.channel);

    expect(new Map(reversed.nodes.map((node) => [node.id, [node.x, node.y]]))).toEqual(new Map(forward.nodes.map((node) => [node.id, [node.x, node.y]])));
  });

  it('leaves a placement with no crossing and nothing to shorten where it is', () => {
    /* b sits right below a, the gap between them exactly the channel, so no move shortens the edge. */
    const apart = [box('a', { x: 0, y: 0 }), box('b', { x: 0, y: PITCHES.touching })];
    const refined = refineLayout(apart, [{ from: 'a', to: 'b' }], GAP.channel);

    expect(refined.moves).toBe(0);
    expect(refined.nodes).toEqual(apart);
  });

  it('tests each pair of straight lines once per trial, reading the cost before a trial from the crossings it already knows', () => {
    /* A tangle: sixteen boxes on a four by four lattice, each joined to the boxes a fixed stride away round the lattice, so many straight lines cross and the search runs many trials. */
    const side = 4;
    const lattice = { x: 20, y: 8 };
    const nodes = Array.from({ length: side * side }, (_, at) => box(`n${String(at).padStart(2, '0')}`, { x: (at % side) * lattice.x, y: Math.floor(at / side) * lattice.y }));
    const STRIDES = { long: 7, short: 5 };
    const strides = [STRIDES.short, STRIDES.long];
    const edges = nodes.flatMap((node, at) => strides.map((stride) => ({ from: node.id, to: nodes[(at + stride) % nodes.length]?.id ?? node.id })));
    const refined = refineLayout(nodes, edges, GAP.channel);
    const pairs = (edges.length * (edges.length - 1)) / 2;
    /* The whole cost before and after, and the first table of crossings, each test every pair once. */
    const WHOLE_PASSES = 3;

    expect(refined.touched).toBeGreaterThan(edges.length);
    expect(refined.tests).toBeLessThanOrEqual(WHOLE_PASSES * pairs + refined.touched * (edges.length - 1));
  });

  it('refuses an edge to a node it was not given', () => {
    expect(() => refineLayout(crossed, [{ from: 'a', to: 'z' }], GAP.channel)).toThrow(/names a node that is not in the graph/u);
  });
});

describe('placeAndRoute', () => {
  it('routes the candidate whose refined straight lines cross least, and the route keeps every invariant', () => {
    const placed = placeAndRoute({
      candidates: [
        { gap: GAP.wide, nodes: crossed },
        { gap: GAP.channel, nodes: crossed },
      ],
      edges: crossedEdges,
    });
    const tight = refineLayout(crossed, crossedEdges, GAP.channel);
    const loose = refineLayout(crossed, crossedEdges, GAP.wide);
    const best = Math.min(tight.after.crossings, loose.after.crossings);

    expect(placed.layout.candidates).toBe(2);
    expect(placed.layout.after.crossings).toBe(best);
    expect(placed.stats.crossings).toBeLessThanOrEqual(straightCrossings(placed.nodes, crossedEdges));
    expect(checkRoutes(placed.nodes, placed.edges)).toEqual([]);
  });

  it('refuses a problem with no candidate placement', () => {
    expect(() => placeAndRoute({ candidates: [], edges: crossedEdges })).toThrow(/at least one candidate/u);
  });
});

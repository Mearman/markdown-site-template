import { describe, expect, it } from 'vitest';

import { LEAST_CHANNEL_TRACKS, channelGap } from '../src/lib/graph-drawing';
import { BOX_HEIGHT, BOX_WIDTH, MIN_GAP, layoutForce } from '../src/lib/graph-force';
import { HOP_RADIUS, hopsOf } from '../src/lib/graph-hops';
import { routeGraph } from '../src/lib/graph-route';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { NODE_CLEARANCE, checkRoutes, checkSharedGrid } from '../src/lib/graph-route-check';
import type { RouteEdge, RouteNode } from '../src/lib/graph-route-check';
import type { Point } from '../src/lib/routing';

/* The time a test that routes a generated graph may take on a slow runner sharing its cores. */
const ROUTING_TEST_TIMEOUT = { timeout: 60_000 };

/* Slack for distances computed in floating point. */
const TOUCH = 1e-6;

/* Grid steps between neighbouring leaves of the hub test, and from the hub down to them: enough room for each edge to bend once. */
const HUB_SPREAD = 4;
const HUB_DROP = 8;

const box = (id: string, at: Point): RouteNode => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH, x: at.x, y: at.y });

/* A small seeded generator (mulberry32), so every generated graph is the same on every run. */
function generator(seed: number): () => number {
  const constants = { increment: 0x6d_2b_79_f5, mix: 61, shiftA: 15, shiftB: 7, shiftC: 14, range: 0x1_00_00_00_00 };
  let state = seed;

  return () => {
    state = (state + constants.increment) | 0;
    let value = Math.imul(state ^ (state >>> constants.shiftA), 1 | state);
    value = (value + Math.imul(value ^ (value >>> constants.shiftB), constants.mix | value)) ^ value;

    return ((value ^ (value >>> constants.shiftC)) >>> 0) / constants.range;
  };
}

/* The seed of `tightFixture`. */
const TIGHT_SEED = 24;

/* A graph laid out at the force layout's least gap (`MIN_GAP`), tighter than the site's, where some edges have no path between their slots: six nodes, twelve edges, drawn from seed 24. */
function tightFixture(): { readonly nodes: readonly RouteNode[]; readonly edges: readonly RouteEdge[] } {
  const size = { edges: 12, nodes: 6 };
  const random = generator(TIGHT_SEED);
  const ids = Array.from({ length: size.nodes }, (_, index) => `n${String(index)}`);
  const pairs = new Map<string, RouteEdge>();
  for (let tries = 0; pairs.size < size.edges && tries < size.edges * size.nodes * size.nodes; tries += 1) {
    const a = ids[Math.floor(random() * size.nodes)];
    const b = ids[Math.floor(random() * size.nodes)];
    if (a !== undefined && b !== undefined && a !== b) {
      pairs.set(a < b ? `${a}|${b}` : `${b}|${a}`, { from: a, to: b });
    }
  }
  const edges = [...pairs.values()];
  const layout = layoutForce(ids.map((id) => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH })), edges, { gap: MIN_GAP });

  return {
    edges,
    nodes: ids.map((id) => {
      const centre = layout.centres.get(id);
      if (centre === undefined) {
        throw new Error(`the layout placed no ${id}`);
      }

      return box(id, centre);
    }),
  };
}

/* A random graph laid out by the site's force layout at `gap`, by default the site's least layout gap (`channelGap` of `LEAST_CHANNEL_TRACKS`), with more edges than nodes so sides hold several ends. */
function randomGraph(seed: number, gap = channelGap(LEAST_CHANNEL_TRACKS)): { readonly nodes: readonly RouteNode[]; readonly edges: readonly RouteEdge[] } {
  const random = generator(seed);
  const sizes = { least: 5, spread: 7 };
  const count = sizes.least + Math.floor(random() * sizes.spread);
  const ids = Array.from({ length: count }, (_, index) => `n${String(index)}`);
  const pairs = new Map<string, RouteEdge>();
  for (let tries = 0; pairs.size < count * 2 && tries < count * count * count; tries += 1) {
    const a = ids[Math.floor(random() * count)];
    const b = ids[Math.floor(random() * count)];
    if (a !== undefined && b !== undefined && a !== b) {
      pairs.set(a < b ? `${a}|${b}` : `${b}|${a}`, { from: a, to: b });
    }
  }
  const edges = [...pairs.values()];
  const layout = layoutForce(ids.map((id) => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH })), edges, { gap });

  return {
    edges,
    nodes: ids.map((id) => {
      const centre = layout.centres.get(id);
      if (centre === undefined) {
        throw new Error(`the layout placed no ${id}`);
      }

      return box(id, centre);
    }),
  };
}

describe('routeGraph ports', ROUTING_TEST_TIMEOUT, () => {
  const seeds = Array.from({ length: 16 }, (_, index) => index + 1);

  it.each(seeds)('gives every end a port of its own, off the corners, on the shared grid for seed %i', (seed) => {
    const { edges, nodes } = randomGraph(seed);
    const result = routeGraph(nodes, edges);
    const ends = result.edges.flatMap((edge) => [edge.points[0], edge.points.at(-1)]).map((end) => `${String(end?.x)},${String(end?.y)}`);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
    expect(new Set(ends).size).toBe(ends.length);
  });

  it('routes every edge of a tight fixture with unique ports on the shared grid and keeps every invariant', () => {
    const { edges, nodes } = tightFixture();
    const result = routeGraph(nodes, edges);
    const ends = result.edges.flatMap((edge) => [edge.points[0], edge.points.at(-1)]).map((end) => `${String(end?.x)},${String(end?.y)}`);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
    expect(new Set(ends).size).toBe(ends.length);
  });

  it.each(seeds)('puts no crossing, and so no hop, within the node clearance and a hop radius of any box, for seed %i', (seed) => {
    const { edges, nodes } = randomGraph(seed);
    const result = routeGraph(nodes, edges);
    const hops = hopsOf(result.edges.map((edge) => ({ id: `${edge.from}>${edge.to}`, points: edge.points })));
    const near = hops.flatMap((hop) =>
      result.nodes.flatMap((node) => {
        const dx = Math.max(0, Math.abs(hop.at.x - node.x) - node.width / 2);
        const dy = Math.max(0, Math.abs(hop.at.y - node.y) - node.height / 2);

        return Math.hypot(dx, dy) < NODE_CLEARANCE + HOP_RADIUS - TOUCH ? [`${hop.edge} hops at ${String(hop.at.x)}, ${String(hop.at.y)} beside ${node.id}`] : [];
      }),
    );

    expect(near).toEqual([]);
  });

  it('spreads a hub whose edges all leave by one side along that side in the order of the nodes they reach, so none of them cross', () => {
    const across = BOX_WIDTH + HUB_SPREAD * GRID_PITCH;
    const below = BOX_HEIGHT + HUB_DROP * GRID_PITCH;
    const leaves = [-1, 0, 1].map((column) => box(`leaf${String(column + 1)}`, { x: column * across, y: below }));
    const result = routeGraph([box('hub', { x: 0, y: 0 }), ...leaves], leaves.map((leaf) => ({ from: 'hub', to: leaf.id })));
    const starts = result.edges.map((edge) => {
      const [start] = edge.points;
      if (start === undefined) {
        throw new Error(`the edge to ${edge.to} has no points`);
      }

      return { to: edge.to, x: start.x };
    });

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(result.stats.crossings).toBe(0);
    expect([...starts].sort((a, b) => a.x - b.x).map((start) => start.to)).toEqual(['leaf0', 'leaf1', 'leaf2']);
  });
});

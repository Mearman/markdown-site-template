import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { BOX_HEIGHT, BOX_WIDTH, CLEARANCE, countCrossings, layoutForce, legalise, routeKey, separationRounds } from '../src/lib/graph-force';
import type { ForceEdge, ForceLayout, ForceNode } from '../src/lib/graph-force';
import { segmentHitsRect } from '../src/lib/routing';
import type { Point } from '../src/lib/routing';
import { NODE_SIZES } from '../src/lib/graph-label';
import { getSite } from '../src/lib/site';

const half = 2;
const touch = 1e-6;
const wideGap = 40;

/* A node with the least box every site node has. */
const sized = (id: string): ForceNode => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH });

/* The time a test that lays out a graph the size of the site may take: a full force layout, which on a slow runner sharing its cores with the other turbo tasks runs well past vitest's default. */
const LAYOUT_TEST_TIMEOUT = { timeout: 60_000 };

/* The SHA-256 of the fixed ring's layout, the same on x64 and arm64. */
const PINNED_LAYOUT = '365a3a67673b226fa7585edb9b472800a6c6c5da8c8041143c53b7e87961eb05';

/** A graph whose plain force layout has crossings: two interleaved paths between the same four hubs. */
function fixture(): { readonly edges: readonly ForceEdge[]; readonly nodes: readonly ForceNode[] } {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
  const pairs = [['a', 'g'], ['b', 'h'], ['c', 'i'], ['d', 'j'], ['e', 'k'], ['f', 'l'], ['a', 'h'], ['b', 'g'], ['c', 'j'], ['d', 'i'], ['e', 'l'], ['f', 'k'], ['a', 'b'], ['g', 'h'], ['c', 'd'], ['i', 'j']] as const;

  return { edges: pairs.map(([from, to]) => ({ from, to })), nodes: ids.map(sized) };
}

/* Each node's box size, by id. */
const sizesOf = (nodes: readonly ForceNode[]): ReadonlyMap<string, ForceNode> => new Map(nodes.map((node) => [node.id, node] as const));

/* A node's box, which every node a layout placed has. */
function sizeIn(sizes: ReadonlyMap<string, ForceNode>, id: string): ForceNode {
  const size = sizes.get(id);
  if (size === undefined) {
    throw new Error(`no size for ${id}`);
  }

  return size;
}

/** Every route segment against every grown box of a node the edge does not end at. */
function violations(layout: ForceLayout, edges: readonly ForceEdge[], sizes: ReadonlyMap<string, ForceNode>): string[] {
  const found: string[] = [];
  for (const edge of edges) {
    const route = layout.routes.get(routeKey(edge)) ?? [];
    for (const [id, centre] of layout.centres) {
      if (id === edge.from || id === edge.to) {
        continue;
      }
      const { height, width } = sizeIn(sizes, id);
      const grown = { bottom: centre.y + height / half + CLEARANCE - touch, left: centre.x - width / half - CLEARANCE + touch, right: centre.x + width / half + CLEARANCE - touch, top: centre.y - height / half - CLEARANCE + touch };
      for (let i = 0; i + 1 < route.length; i += 1) {
        const a: Point | undefined = route[i];
        const b: Point | undefined = route[i + 1];
        if (a !== undefined && b !== undefined && segmentHitsRect(a, b, grown)) {
          found.push(`${routeKey(edge)} passes ${id}`);
        }
      }
    }
  }

  return found;
}

function overlaps(layout: ForceLayout, sizes: ReadonlyMap<string, ForceNode>, gap = 0): string[] {
  const entries = [...layout.centres];

  return entries.flatMap(([a, p], i) =>
    entries.slice(i + 1).flatMap(([b, q]) => {
      const one = sizeIn(sizes, a);
      const two = sizeIn(sizes, b);

      return Math.abs(p.x - q.x) < (one.width + two.width) / half + gap - touch && Math.abs(p.y - q.y) < (one.height + two.height) / half + gap - touch ? [`${a} overlaps ${b}`] : [];
    }),
  );
}

describe('layoutForce', () => {
  it('is deterministic whatever order the nodes and edges arrive in', () => {
    const { edges, nodes } = fixture();
    const first = layoutForce(nodes, edges);
    const second = layoutForce([...nodes].reverse(), [...edges].reverse());

    expect([...first.centres].sort(([a], [b]) => a.localeCompare(b))).toEqual([...second.centres].sort(([a], [b]) => a.localeCompare(b)));
    expect([...first.routes].sort(([a], [b]) => a.localeCompare(b))).toEqual([...second.routes].sort(([a], [b]) => a.localeCompare(b)));
  });

  it('keeps every box apart and every edge out of every other box with the clearance', () => {
    const { edges, nodes } = fixture();
    const layout = layoutForce(nodes, edges);

    expect(overlaps(layout, sizesOf(nodes))).toEqual([]);
    expect(violations(layout, edges, sizesOf(nodes))).toEqual([]);
  });

  it('keeps boxes of different heights apart by their own sizes', () => {
    const { edges, nodes } = fixture();
    const mixed = nodes.map((node, index) => ({ ...node, height: BOX_HEIGHT * (1 + (index % half)) }));
    const layout = layoutForce(mixed, edges, { gap: wideGap });

    expect(overlaps(layout, sizesOf(mixed), wideGap)).toEqual([]);
    expect(violations(layout, edges, sizesOf(mixed))).toEqual([]);
  });

  it('has fewer crossings than the plain force layout', () => {
    const { edges, nodes } = fixture();
    const plain = countCrossings(edges, layoutForce(nodes, edges, { reduce: false }).routes);
    const reduced = countCrossings(edges, layoutForce(nodes, edges).routes);

    expect(plain).toBeGreaterThan(0);
    expect(reduced).toBeLessThan(plain);
  });

  it('keeps a wider gap between boxes when asked, and refuses one too narrow for a channel', () => {
    const { edges, nodes } = fixture();
    const layout = layoutForce(nodes, edges, { gap: wideGap });

    expect(overlaps(layout, sizesOf(nodes), wideGap)).toEqual([]);
    expect(() => layoutForce(nodes, edges, { gap: CLEARANCE })).toThrow(/leaves no channel/u);
  });

  it('skips visibility-graph edge routing when route is false while keeping identical centres and size', () => {
    const { edges, nodes } = fixture();
    const withRoutes = layoutForce(nodes, edges);
    const centresOnly = layoutForce(nodes, edges, { route: false });

    expect(centresOnly.routes.size).toBe(0);
    expect([...centresOnly.centres]).toEqual([...withRoutes.centres]);
    expect({ height: centresOnly.height, width: centresOnly.width }).toEqual({ height: withRoutes.height, width: withRoutes.width });
  });

  it('refuses an edge to a node that is not there', () => {
    expect(() => layoutForce([sized('a')], [{ from: 'a', to: 'b' }])).toThrow(/not in the graph/u);
  });
});

describe('layoutForce on the real site graph', LAYOUT_TEST_TIMEOUT, () => {
  const graph = getSite().graph;
  const nodes = graph.nodes.map((node) => ({ ...NODE_SIZES[node.kind], id: node.id }));
  const edges = graph.edges.map((edge) => ({ from: edge.from, to: edge.to }));
  const layout = layoutForce(nodes, edges);

  it('places every node and routes every edge', () => {
    expect(layout.centres.size).toBe(nodes.length);
    expect(layout.routes.size).toBe(new Set(edges.map(routeKey)).size);
  });

  it('never lets an edge pass through a node and keeps the clearance', () => {
    expect(overlaps(layout, sizesOf(nodes))).toEqual([]);
    expect(violations(layout, edges, sizesOf(nodes))).toEqual([]);
  });

  it('has no more crossings than the plain force layout', () => {
    expect(countCrossings(edges, layout.routes)).toBeLessThanOrEqual(countCrossings(edges, layoutForce(nodes, edges, { reduce: false }).routes));
  });
});

describe('layoutForce on every machine', LAYOUT_TEST_TIMEOUT, () => {
  /* A ring the size of the site graph with a chord from every node seven along, large enough that the start places use many angles and the force iterations amplify any last-bit difference. */
  const size = { nodes: 90, chord: 7 };
  const ids = Array.from({ length: size.nodes }, (_, index) => `n${String(index)}`);
  const ring = ids.flatMap((id, index) => [
    { from: id, to: ids[(index + 1) % size.nodes] ?? id },
    { from: id, to: ids[(index * size.chord) % size.nodes] ?? id },
  ]).filter((edge) => edge.from !== edge.to);

  it('lays a fixed graph out to the same bits, whatever the processor', () => {
    const layout = layoutForce(
      ids.map(sized),
      ring,
    );
    const digest = createHash('sha256')
      .update(JSON.stringify([...layout.centres].sort(([a], [b]) => (a < b ? -1 : 1))))
      .digest('hex');

    expect(digest).toBe(PINNED_LAYOUT);
  });
});

describe('legalise', () => {
  const stack = { count: 12, gap: 40 };
  const clashes = (positions: ReadonlyMap<string, { readonly x: number; readonly y: number }>, gap: number): string[] => {
    const all = [...positions];

    return all.flatMap(([one, a], index) => all.slice(index + 1).flatMap(([two, b]) => (Math.abs(a.x - b.x) < BOX_WIDTH + gap && Math.abs(a.y - b.y) < BOX_HEIGHT + gap ? [`${one}|${two}`] : [])));
  };

  it('gives every box the gap even when all start on one point, the same way every time', () => {
    const ids = Array.from({ length: stack.count }, (_, index) => `n${String(index)}`);
    const start = (): Map<string, { readonly x: number; readonly y: number }> => new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
    const first = start();
    const again = start();
    legalise(new Map(ids.map((id) => [id, sized(id)] as const)), first, stack.gap);
    legalise(new Map([...ids].reverse().map((id) => [id, sized(id)] as const)), again, stack.gap);

    expect(clashes(first, stack.gap)).toEqual([]);
    expect(again).toEqual(first);
  });

  it('leaves boxes that already keep the gap where they are', () => {
    const ids = ['a', 'b', 'c'];
    const apart = new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: BOX_WIDTH + stack.gap, y: 0 }],
      ['c', { x: 0, y: BOX_HEIGHT + stack.gap }],
    ]);
    const moved = new Map(apart);
    legalise(new Map(ids.map((id) => [id, sized(id)] as const)), moved, stack.gap);

    expect(moved).toEqual(apart);
  });
});

describe('separationRounds', () => {
  const small = 3;
  const large = 5000;

  it('never drops below the base number of rounds for a small graph', () => {
    expect(separationRounds(small)).toBeGreaterThanOrEqual(separationRounds(0));
  });

  it('grows with the number of nodes, so a crowded graph is given the rounds it needs', () => {
    expect(separationRounds(large)).toBeGreaterThan(separationRounds(small));
    expect(separationRounds(large * 2)).toBeGreaterThan(separationRounds(large));
  });
});

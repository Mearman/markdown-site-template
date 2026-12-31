import { describe, expect, it } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { browserProblem, placeBrowserGraph } from '../src/lib/graph-browser-layout';
import { HUB_DEGREE } from '../src/lib/graph-browser-position';
import { validGeometry, widenedBounds } from '../src/lib/graph-browser-reuse';
import type { Limits } from '../src/lib/graph-browser-reuse';
import { drawingOf, routingOf } from '../src/lib/graph-drawing-view';
import { foldedMap, foldsOf } from '../src/lib/graph-fold';
import { HOP_RADIUS, hopsOf } from '../src/lib/graph-hops';
import { routeMissing } from '../src/lib/graph-browser-route';
import { NODE_SIZES } from '../src/lib/graph-label';
import { checkRoutes, checkSharedGrid, checkSubgraphs, edgeKey, pairKey, polylineLength, simplify } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { getSite } from '../src/lib/site';

/* The published map grows with every post and each distinct pair is one path search, so the budget grows with it, with room for a shared runner that is several times slower than an idle one. */
const millisecondsPerPair = 300;
const siteTimeout = new Set(getSite().graph.edges.map(pairKey)).size * millisecondsPerPair;
const few: Graph = {
  edges: [{ from: 'a', kind: 'parent', to: 'b' }],
  nodes: ['a', 'b', 'c'].map((id) => ({ id, kind: 'tag', label: id, url: `/tags/${id}/` })),
  subgraphs: [],
};

describe('layout from public input alone', () => {
  it('keeps long citation columns close to their hubs and shared tags in the gap between them', () => {
    const hubs = [
      { id: 'guide', kind: 'page' as const, label: 'Guide', url: '/guide/' },
      { id: 'essay', kind: 'post' as const, label: 'Essay', url: '/essay/' },
    ];
    const tags = ['one', 'two'].map((id) => ({ id, kind: 'tag' as const, label: id, url: `/tags/${id}/` }));
    const citations = hubs.flatMap(({ id: from }) => Array.from({ length: HUB_DEGREE }, (_, i) => ({
      from, kind: 'external' as const, to: `${from}-${String(i)}`,
    })));
    const problem = browserProblem({
      edges: [...citations, ...hubs.flatMap(({ id: from }) => tags.map(({ id: to }) => ({ from, kind: 'tag' as const, to })))],
      nodes: [...hubs, ...tags, ...citations.map(({ to: id }) => ({ id, kind: 'external' as const, label: id, url: `https://example.com/${id}` }))],
      subgraphs: [{
        id: 'papers', label: 'Papers', nodes: citations.filter(({ from }) => from === 'guide').map(({ to }) => to),
        subgraphs: [], url: 'https://example.com/',
      }],
    });
    const placed = placeBrowserGraph(problem);
    expect(placed.edges).toHaveLength(citations.length);
    const nodes = new Map(placed.nodes.map((node) => [node.id, node]));
    for (const edge of placed.edges) {
      const hub = nodes.get(edge.from);
      const target = nodes.get(edge.to);
      if (!hub || !target) {
        throw new Error('missing citation endpoint');
      }
      // A distant row should add vertical distance, without a matching horizontal detour.
      expect(polylineLength(edge.points)).toBeLessThan(Math.abs(target.y - hub.y) + target.width);
      expect(edge.points.length - 2).toBe(2);
    }
    const guide = nodes.get('guide');
    const essay = nodes.get('essay');
    for (const { id } of tags) {
      const tag = nodes.get(id);
      if (!guide || !essay || !tag) {
        throw new Error('missing hub or shared tag');
      }
      expect(tag.x).toBeGreaterThan(guide.x);
      expect(tag.x).toBeLessThan(essay.x);
      expect(Math.abs(tag.y - guide.y)).toBeLessThanOrEqual(tag.width);
    }
    const edges = [...placed.edges, ...routeMissing(placed, problem.edges)];
    expect(edges).toHaveLength(problem.edges.length);
    expect(validGeometry({ ...placed, edges })).toBe(true);
  });

  it('places disconnected and empty graphs without a hub or a URL group', () => {
    const placed = placeBrowserGraph(browserProblem(few));
    expect(placed.nodes.map((node) => node.id).sort()).toEqual(['a', 'b', 'c']);
    expect(placed.nodes.every(({ x, y }) => x > 0 && y > 0)).toBe(true);
    expect(placeBrowserGraph(browserProblem({ edges: [], nodes: [], subgraphs: [] })).nodes).toEqual([]);
  });

  it('rejects cyclic and orphaned group declarations before laying out their children', () => {
    const group = { id: 'group', label: 'A', nodes: ['a'], subgraphs: ['group'], url: '/a/' };
    expect(() => browserProblem({ ...few, subgraphs: [group] })).toThrow(/invalid child group/u);
    expect(() => browserProblem({ ...few, subgraphs: [{ ...group, parent: 'absent' }] })).toThrow(/invalid graph group/u);
  });

  /* A node with a link on every port leaves the router nothing to choose: its links evict one another in turn until the search gives up. */
  it('leaves every node on the published map a port to spare', () => {
    const { neighbours, nodes } = browserProblem(getSite().graph);
    const perimeter = ({ height, width }: { readonly height: number; readonly width: number }): number => 2 * (width / GRID_PITCH - 1 + (height / GRID_PITCH - 1));

    expect(nodes.filter((node) => (neighbours.get(node.id)?.length ?? 0) >= perimeter(node)).map(({ id }) => id)).toEqual([]);
  });

  it('routes every distinct pair on the published map, from scratch', () => {
    const graph = getSite().graph;
    const problem = browserProblem(graph);
    const placed = placeBrowserGraph(problem);
    const routes = [...placed.edges, ...routeMissing(placed, problem.edges)];
    const bounds = { ...placed.bounds, ...routes.reduce<Limits>((limits, { points }) => widenedBounds(limits, points), placed.bounds) };
    expect(placed.nodes).toHaveLength(graph.nodes.length);
    expect(placed.subgraphs).toHaveLength(graph.subgraphs.length);
    expect(new Set(routes.map(pairKey))).toEqual(new Set(graph.edges.map(pairKey)));
    const kinds = new Map(graph.nodes.map(({ id, kind }) => [id, kind]));
    for (const { id, height, width } of placed.nodes) {
      expect({ height, width }).toEqual(NODE_SIZES[kinds.get(id) ?? 'ghost']);
    }
    expect(checkSubgraphs(placed.nodes, placed.subgraphs)).toEqual([]);
    expect(checkRoutes(placed.nodes, routes, placed.subgraphs)).toEqual([]);
    expect(checkSharedGrid(routes, GRID_PITCH)).toEqual([]);
    expect(validGeometry({ ...placed, bounds, edges: routes })).toBe(true);
    const drawing = drawingOf(graph, { ...placed, bounds, edges: routes });
    const folds = foldsOf(drawing.edges, drawing.subgraphs, 1);
    const closed = foldedMap(drawing, folds, new Set());
    expect(validGeometry(routingOf(closed), placed.subgraphs)).toBe(true);
    expect(closed.nodes.length + folds.owner.size).toBe(graph.nodes.length);
    expect(foldedMap(drawing, folds, new Set(folds.counts.keys()))).toBe(drawing);
    expect(routes.every(({ points }) => simplify(points).length === points.length)).toBe(true);
    const hops = hopsOf(routes.map((edge) => ({ ...edge, id: edgeKey(edge) })));
    const sorted = [...hops].sort((a, b) => a.at.x - b.at.x);
    const diameter = 2 * HOP_RADIUS;
    for (const [index, { at }] of sorted.entries()) {
      for (let next = index + 1; next < sorted.length; next += 1) {
        const other = sorted[next]?.at;
        if (!other || other.x - at.x >= diameter) {
          break;
        }
        expect(Math.hypot(other.x - at.x, other.y - at.y)).toBeGreaterThanOrEqual(diameter);
      }
    }

    // A late resume builds just the track intervals the last searches visit. A link displaced earlier in the full run may take another path here, so the resumed map only has to be complete and valid.
    const lastBatch = 5;
    const prefix = routes.slice(0, -lastBatch);
    const resumed = [...prefix, ...routeMissing({ ...placed, edges: prefix }, problem.edges)];
    expect(resumed).toHaveLength(routes.length);
    expect(new Set(resumed.map(pairKey))).toEqual(new Set(routes.map(pairKey)));
    const resumedBounds = { ...placed.bounds, ...resumed.reduce<Limits>((limits, { points }) => widenedBounds(limits, points), placed.bounds) };
    expect(validGeometry({ ...placed, bounds: resumedBounds, edges: resumed })).toBe(true);
  }, siteTimeout);
});

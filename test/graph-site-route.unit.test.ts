import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { HUB_DEGREE } from '../src/lib/graph-browser-position';
import { routeProblemOf } from '../src/lib/graph-drawing';
import { checkRoutes, checkSharedGrid } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { directoryStore, memoryStore, routeMemoised } from '../src/lib/graph-route-memo';
import { routeSite } from '../src/lib/graph-site-route';

const hub = 'article';
const links = Array.from({ length: HUB_DEGREE }, (_, i) => `link-${String(i)}`);
const graph: Graph = {
  edges: [
    ...links.map((to) => ({ from: hub, kind: 'external' as const, to })),
    { from: hub, kind: 'parent', to: 'other' },
    { from: 'other', kind: 'parent', to: 'third' },
  ],
  nodes: [
    { id: hub, kind: 'post', label: hub, url: '/posts/article/' },
    ...[...links, 'other', 'third'].map((id) => ({ id, kind: 'external' as const, label: id, url: `https://example.com/${id}` })),
  ],
  subgraphs: [],
};

describe('bundling a busy page at build time', () => {
  it('survives a stop after a single join, validates the result and reuses the whole drawing', () => {
    const dir = mkdtempSync(join(process.cwd(), 'node_modules', '.vite-site-route-'));
    try {
      const problem = routeProblemOf(graph);
      const first = directoryStore(dir, (step) => {
        if (step === 'ray') {
          throw new Error('stop here');
        }
      });
      expect(() => routeSite(graph, problem, first)).toThrow('stop here');
      const hits: boolean[] = [];
      const restart = directoryStore(dir, (step, hit) => {
        if (step === 'ray') {
          hits.push(hit);
        }
      });
      const { result, bundled, reused } = routeSite(graph, problem, restart);
      expect(bundled).toBe(true);
      expect(reused).toBe(false);
      expect(hits).toEqual([true, false]);
      expect(result.edges).toHaveLength(graph.edges.length);
      expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
      expect(checkSharedGrid(result.edges, GRID_PITCH)).toEqual([]);
      expect(result.stats.crossings).toBeLessThanOrEqual(result.layout.before.crossings);
      expect(routeSite(graph, problem, directoryStore(dir))).toEqual({ bundled: true, result, reused: true });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it('retains the existing grid router and its cache for graphs without a hub', () => {
    const pair: Graph = { edges: graph.edges.slice(0, 1), nodes: graph.nodes.slice(0, 2), subgraphs: [] };
    const problem = routeProblemOf(pair);
    const store = memoryStore();
    const { result } = routeMemoised(problem, store);
    expect(routeSite(pair, problem, store)).toEqual({ result, reused: true });
  });
});

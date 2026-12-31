import { describe, expect, it, vi } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { layoutInBrowser } from '../src/lib/graph-browser';
import type { GraphStore } from '../src/lib/graph-browser-cache';
import { updateGraph } from '../src/lib/graph-browser-update';
import { drawingOf } from '../src/lib/graph-drawing-view';
import { checkRoutes } from '../src/lib/graph-route-check';

const graph: Graph = {
  edges: [{ from: 'a', kind: 'parent', to: 'b' }],
  nodes: ['a', 'b'].map((id) => ({ id, kind: 'tag', label: id, url: `/tags/${id}/` })),
  subgraphs: [],
};

const original = drawingOf(graph, (await layoutInBrowser(graph)).geometry);
const request = { drawing: original, modified: Date.parse('2025-01-02T00:00:00Z') };

describe('refreshing the map on a static page', () => {
  it('keeps the original DOM and checkpoints the server routes for unchanged input', async () => {
    const write = vi.fn(async () => Promise.resolve());
    const store: GraphStore = { close: () => undefined, read: async () => Promise.resolve([]), write };
    const unchanged = await updateGraph(request, Response.json(graph), store);
    expect(unchanged).toBeUndefined();
    expect(write).toHaveBeenCalledOnce();
  });

  it('uses the new public title and URL, then appends a node and link around the old path', async () => {
    const nodes = [...graph.nodes.map((node) => ({ ...node, label: 'New', url: '/tags/new/' })), { id: 'c', kind: 'tag', label: 'Extra', url: '/tags/c/' }];
    const changed = { ...graph, edges: [...graph.edges, { from: 'a', kind: 'parent', to: 'c' }], nodes };
    const updated = await updateGraph(request, Response.json(changed), undefined);
    expect(updated?.nodes[0]).toMatchObject({ label: 'New', lines: ['New'], url: '/tags/new/' });
    expect(updated?.nodes).toHaveLength(nodes.length);
    expect(updated?.edges[0]?.points).toEqual(original.edges[0]?.points);
    expect(updated?.edges).toHaveLength(changed.edges.length);
    expect(checkRoutes(updated?.nodes ?? [], updated?.edges ?? [])).toEqual([]);
  });

  it('ignores a failed or older response and rejects unsafe new links', async () => {
    const unsafe = { ...graph, nodes: graph.nodes.map((node) => ({ ...node, url: 'javascript:alert(0)' })) };
    const old = Response.json(unsafe, { headers: { 'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT' } });
    expect(await updateGraph(request, old, undefined)).toBeUndefined();
    expect(await updateGraph(request, Response.error(), undefined)).toBeUndefined();
    await expect(updateGraph(request, Response.json(unsafe), undefined)).rejects.toThrow();
  });
});

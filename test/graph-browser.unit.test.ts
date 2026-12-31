import { describe, expect, it } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { layoutInBrowser } from '../src/lib/graph-browser';
import { drawingOf } from '../src/lib/graph-drawing';
import { drawingOf as drawGeometry, routingOf } from '../src/lib/graph-drawing-view';
import { NODE_SIZES } from '../src/lib/graph-label';
import { routeGraph } from '../src/lib/graph-route';
import { checkRoutes, checkSharedGrid } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';

const graph: Graph = {
  edges: [{ from: 'tag:a', kind: 'parent', to: 'tag:b' }],
  nodes: [
    { id: 'tag:a', kind: 'tag', label: 'First label', url: '/tags/a/' },
    { id: 'tag:b', kind: 'tag', label: 'Second label', url: '/tags/b/' },
  ],
  subgraphs: [],
};

describe('the server layout as a starting point', () => {
  it('recovers the ports before the renderer extended them onto the outlines, without caching labels, links or hops', () => {
    const separation = 2 * NODE_SIZES.tag.width;
    const route = routeGraph(graph.nodes.map(({ id, kind }, i) => ({ ...NODE_SIZES[kind], id, x: i * separation, y: 0 })), graph.edges);
    const drawn = drawingOf(graph, route);
    const recovered = routingOf(drawn);

    expect(checkRoutes(recovered.nodes, recovered.edges)).toEqual([]);
    expect(checkSharedGrid(recovered.edges, GRID_PITCH)).toEqual([]);
    expect(JSON.stringify(recovered)).not.toMatch(/label|url|hops/u);
    expect(drawGeometry(graph, recovered)).toEqual(drawn);
  });

  it('recovers inward ports where a group is itself linked to a descendant', async () => {
    const nested: Graph = {
      edges: [{ from: 'root', kind: 'link', to: 'leaf' }],
      nodes: ['root', 'leaf', 'other'].map((id) => ({ id, kind: 'external', label: id, url: `https://example.org/${id}` })),
      subgraphs: [
        { id: 'group', label: 'example.org', node: 'root', nodes: [], subgraphs: ['child'], url: 'https://example.org/' },
        { id: 'child', label: 'articles', nodes: ['leaf', 'other'], parent: 'group', subgraphs: [], url: 'https://example.org/articles/' },
      ],
    };
    const { geometry } = await layoutInBrowser(nested);
    const result = routingOf(drawGeometry(nested, geometry));
    expect(result.edges).toEqual(geometry.edges);
    expect(checkRoutes(result.nodes, result.edges, result.subgraphs)).toEqual([]);
  });
});

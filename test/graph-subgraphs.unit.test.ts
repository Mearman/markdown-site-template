// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import type { DrawnEdge, DrawnNode, DrawnSubgraph } from '../src/components/GraphMarks';
import { GraphViewer } from '../src/components/GraphViewer';
import { VISIONS, simulate } from '../src/lib/colour-vision';
import { channelsOf, contrastRatio, hexOf } from '../src/lib/contrast';
import type { GraphSubgraph } from '../src/lib/graph';
import { layoutCompound } from '../src/lib/graph-compound';
import { refineLayout } from '../src/lib/graph-layout-refine';
import { routeGraph } from '../src/lib/graph-route';
import { NODE_CLEARANCE, boxOf, checkRoutes, checkSharedGrid, checkSubgraphs, edgeKey, headerBoxOf, segmentsOf } from '../src/lib/graph-route-check';
import type { RouteEdge, RouteNode, RouteSubgraph } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { relatedSubgraphs } from '../src/lib/graph-selection';
import { grow as growRect, segmentHitsRect } from '../src/lib/routing';
import { kindColours, schemePages } from '../src/styles/graph-colours';
import { SUBGRAPH_TINT } from '../src/styles/graph-viewer.css';
import { minimumContrast } from '../src/styles/timeline-colours';
import { tokens } from '../src/styles/tokens';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const BOX_W = 224;
const BOX_H = 56;
const COMPOUND_TRACKS = 6;
const COMPOUND_GAP = COMPOUND_TRACKS * GRID_PITCH;
const DEPTH_LIMIT = 6;
const SUBGRAPH_CONTENT_DEPTH = 6;

const COMPACT_W = 84;
const COMPACT_H = 56;
const HEADER_SG_HEADER_COLS = 8;
const HEADER_SG_HEIGHT_ROWS = 20;
const HEADER_SG_WIDTH_COLS = 28;
const HEADER_CHILD_X_COLS = 6;
const HEADER_WEST_X_COLS = 20;
const HEADER_WEST_Y_COLS = 9;
const HEADER_NORTH_X_COLS = 8;
const HEADER_NORTH_Y_COLS = 16;

const INTRUDE_HEADER_COLS = 5;
const INTRUDE_HEIGHT_ROWS = 14;
const INTRUDE_WIDTH_COLS = 20;
const INTRUDE_CHILD_X_COLS = 4;
const INTRUDE_OUTSIDE_X_COLS = 16;

const HEADER_TEST_SG: RouteSubgraph = {
  headerHeight: GRID_PITCH,
  headerWidth: HEADER_SG_HEADER_COLS * GRID_PITCH,
  height: HEADER_SG_HEIGHT_ROWS * GRID_PITCH,
  id: 'subgraph:https://example.com',
  nodes: ['child-a', 'child-b'],
  subgraphs: [],
  width: HEADER_SG_WIDTH_COLS * GRID_PITCH,
  x: 0,
  y: 0,
};

const INTRUSION_SG: RouteSubgraph = {
  headerHeight: GRID_PITCH,
  headerWidth: INTRUDE_HEADER_COLS * GRID_PITCH,
  height: INTRUDE_HEIGHT_ROWS * GRID_PITCH,
  id: 'subgraph:https://intrude.example',
  nodes: ['in-1', 'in-2'],
  subgraphs: [],
  width: INTRUDE_WIDTH_COLS * GRID_PITCH,
  x: 0,
  y: 0,
};

function compositeOver(foreground: string, background: string, alpha: number): string {
  const [fr, fg, fb] = channelsOf(foreground);
  const [br, bg, bb] = channelsOf(background);
  const blend = (under: number, top: number): number => under + (top - under) * alpha;

  return hexOf([blend(br, fr), blend(bg, fg), blend(bb, fb)]);
}

function makeCompoundFixture(): {
  readonly edges: readonly RouteEdge[];
  readonly nodes: readonly { readonly height: number; readonly id: string; readonly width: number }[];
  readonly subgraphs: readonly GraphSubgraph[];
} {
  const subgraphs: readonly GraphSubgraph[] = [
    {
      id: 'subgraph:https://example.org',
      label: 'example.org',
      nodes: ['ext:root-a', 'ext:root-b'],
      subgraphs: ['subgraph:https://example.org/org'],
      url: 'https://example.org',
    },
    {
      id: 'subgraph:https://example.org/org',
      label: 'org',
      nodes: ['ext:org-prefix', 'ext:org-one', 'ext:org-two'],
      parent: 'subgraph:https://example.org',
      subgraphs: [],
      url: 'https://example.org/org',
    },
  ];
  const nodes = [
    { height: BOX_H, id: 'post:first', width: BOX_W },
    { height: BOX_H, id: 'post:second', width: BOX_W },
    { height: BOX_H, id: 'ext:root-a', width: BOX_W },
    { height: BOX_H, id: 'ext:root-b', width: BOX_W },
    { height: BOX_H, id: 'ext:org-prefix', width: BOX_W },
    { height: BOX_H, id: 'ext:org-one', width: BOX_W },
    { height: BOX_H, id: 'ext:org-two', width: BOX_W },
  ];
  const edges: readonly RouteEdge[] = [
    { from: 'post:first', to: 'post:second' },
    { from: 'post:first', to: 'ext:root-a' },
    { from: 'post:first', to: 'ext:org-prefix' },
    { from: 'post:second', to: 'ext:org-one' },
    { from: 'ext:root-b', to: 'ext:org-two' },
  ];

  return { edges, nodes, subgraphs };
}

describe('compound layout, refinement and routing with nested subgraphs', () => {
  it('maintains containment, disjointness, header clearance and octilinear routing invariants', () => {
    const { edges, nodes, subgraphs } = makeCompoundFixture();
    const laidOut = layoutCompound(nodes, edges, subgraphs, COMPOUND_GAP);
    expect(checkSubgraphs(laidOut.nodes, laidOut.subgraphs)).toEqual([]);

    const refined = refineLayout(laidOut.nodes, edges, COMPOUND_GAP, laidOut.subgraphs);
    expect(checkSubgraphs(refined.nodes, refined.subgraphs)).toEqual([]);
    expect(refined.after.crossings).toBeLessThanOrEqual(refined.before.crossings);

    const routed = routeGraph(refined.nodes, edges, refined.subgraphs);
    expect(checkSubgraphs(routed.nodes, routed.subgraphs)).toEqual([]);
    expect(checkRoutes(routed.nodes, routed.edges, routed.subgraphs)).toEqual([]);
  });

  it('produces identical node, subgraph and route geometry when inputs are reversed', () => {
    const { edges, nodes, subgraphs } = makeCompoundFixture();
    const forwardLayout = layoutCompound(nodes, edges, subgraphs, COMPOUND_GAP);
    const reverseLayout = layoutCompound([...nodes].reverse(), [...edges].reverse(), [...subgraphs].reverse(), COMPOUND_GAP);

    expect(new Map(reverseLayout.nodes.map((node) => [node.id, { x: node.x, y: node.y }]))).toEqual(
      new Map(forwardLayout.nodes.map((node) => [node.id, { x: node.x, y: node.y }])),
    );
    expect(new Map(reverseLayout.subgraphs.map((sg) => [sg.id, { headerHeight: sg.headerHeight, headerWidth: sg.headerWidth, height: sg.height, width: sg.width, x: sg.x, y: sg.y }]))).toEqual(
      new Map(forwardLayout.subgraphs.map((sg) => [sg.id, { headerHeight: sg.headerHeight, headerWidth: sg.headerWidth, height: sg.height, width: sg.width, x: sg.x, y: sg.y }])),
    );

    const forwardRefined = refineLayout(forwardLayout.nodes, edges, COMPOUND_GAP, forwardLayout.subgraphs);
    const reverseRefined = refineLayout(reverseLayout.nodes, [...edges].reverse(), COMPOUND_GAP, reverseLayout.subgraphs);
    const forwardRouted = routeGraph(forwardRefined.nodes, edges, forwardRefined.subgraphs);
    const reverseRouted = routeGraph(reverseRefined.nodes, [...edges].reverse(), reverseRefined.subgraphs);

    expect(new Map(reverseRouted.edges.map((edge) => [edgeKey(edge), edge.points]))).toEqual(
      new Map(forwardRouted.edges.map((edge) => [edgeKey(edge), edge.points])),
    );
  });

  it('reorders siblings against their routed edges while preserving their identities and the enclosing box', () => {
    const x = HEADER_CHILD_X_COLS * GRID_PITCH;
    const y = HEADER_NORTH_Y_COLS * GRID_PITCH;
    const nodes = [
      { height: COMPACT_H, id: 'child-a', width: COMPACT_W, x: -x, y: 0 },
      { height: COMPACT_H, id: 'child-b', width: COMPACT_W, x, y: 0 },
      { height: COMPACT_H, id: 'left', width: COMPACT_W, x: -x, y },
      { height: COMPACT_H, id: 'right', width: COMPACT_W, x, y },
    ];
    const edges = [{ from: 'child-a', to: 'right' }, { from: 'left', to: 'child-b' }];
    const result = routeGraph(nodes, edges, [HEADER_TEST_SG]);
    expect(result.nodes).toEqual([{ ...nodes[0], x }, { ...nodes[1], x: -x }, ...nodes.slice(2)]);
    expect(result.subgraphs).toEqual([HEADER_TEST_SG]);
    expect(result.edges.map(({ from, to }) => ({ from, to }))).toEqual(edges);
    expect(result.edges.map((edge) => edge.points.length)).toEqual([2, 2]);
    expect(result.stats.crossings).toBe(0);
    expect(result.stats.length).toBe(2 * (y - COMPACT_H));
    expect(checkSubgraphs(result.nodes, result.subgraphs)).toEqual([]);
    expect(checkRoutes(result.nodes, result.edges, result.subgraphs)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);

    const reversed = routeGraph([...nodes].reverse(), [...edges].reverse(), [{ ...HEADER_TEST_SG, nodes: [...HEADER_TEST_SG.nodes].reverse() }]);
    expect([...reversed.nodes].reverse()).toEqual(result.nodes);
    expect([...reversed.edges].reverse()).toEqual(result.edges);
    expect(routeGraph(result.nodes, edges, [HEADER_TEST_SG]).edges).toEqual(result.edges);
  });

  it('keeps earlier exchanges when a child moves again and a later swap would add bends', () => {
    const x = HEADER_CHILD_X_COLS * GRID_PITCH * 2;
    const y = HEADER_NORTH_Y_COLS * GRID_PITCH;
    const nodes = ['a', 'b', 'c'].flatMap((id, i) => [
      { height: COMPACT_H, id, width: COMPACT_W, x: (i - 1) * x, y: 0 },
      { height: COMPACT_H, id: 'post-' + id, width: COMPACT_W, x: (i - 1) * x, y },
    ]);
    const group = { ...HEADER_TEST_SG, nodes: ['c', 'a', 'b'], width: HEADER_TEST_SG.width * 2 };
    const edges = [{ from: 'a', to: 'post-c' }, { from: 'b', to: 'post-a' }, { from: 'c', to: 'post-b' }];
    const result = routeGraph(nodes, edges, [group]);
    const centres = new Map(result.nodes.map((n) => [n.id, n.x]));
    expect(centres).toEqual(new Map([['a', x], ['b', -x], ['c', 0], ['post-a', -x], ['post-b', 0], ['post-c', x]]));
    expect(checkRoutes(result.nodes, result.edges, result.subgraphs)).toEqual([]);
    expect(result.edges.map((edge) => edge.points.length)).toEqual([2, 2, 2]);
  });

  it('routes edges with full node clearance around every subgraph header box', () => {
    const nodes: readonly RouteNode[] = [
      { height: COMPACT_H, id: 'child-a', width: COMPACT_W, x: -HEADER_CHILD_X_COLS * GRID_PITCH, y: 0 },
      { height: COMPACT_H, id: 'child-b', width: COMPACT_W, x: HEADER_CHILD_X_COLS * GRID_PITCH, y: 0 },
      { height: COMPACT_H, id: 'west', width: COMPACT_W, x: -HEADER_WEST_X_COLS * GRID_PITCH, y: -HEADER_WEST_Y_COLS * GRID_PITCH },
      { height: COMPACT_H, id: 'north', width: COMPACT_W, x: -HEADER_NORTH_X_COLS * GRID_PITCH, y: -HEADER_NORTH_Y_COLS * GRID_PITCH },
    ];
    const edges: readonly RouteEdge[] = [
      { from: 'west', to: 'north' },
      { from: 'west', to: 'child-a' },
      { from: 'north', to: 'child-a' },
    ];

    const routed = routeGraph(nodes, edges, [HEADER_TEST_SG]);
    expect(checkSubgraphs(routed.nodes, routed.subgraphs)).toEqual([]);
    expect(checkRoutes(routed.nodes, routed.edges, routed.subgraphs)).toEqual([]);

    const inflatedHeader = growRect(headerBoxOf(HEADER_TEST_SG), NODE_CLEARANCE);
    for (const edge of routed.edges) {
      expect(segmentsOf(edge.points).some(([a, b]) => segmentHitsRect(a, b, inflatedHeader)), edgeKey(edge)).toBe(false);
    }
  });

  it('routes an unrelated edge around a subgraph rather than crossing through it', () => {
    const nodes: readonly RouteNode[] = [
      { height: COMPACT_H, id: 'in-1', width: COMPACT_W, x: -INTRUDE_CHILD_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'in-2', width: COMPACT_W, x: INTRUDE_CHILD_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'left-out', width: COMPACT_W, x: -INTRUDE_OUTSIDE_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'right-out', width: COMPACT_W, x: INTRUDE_OUTSIDE_X_COLS * GRID_PITCH, y: GRID_PITCH },
    ];
    const edges: readonly RouteEdge[] = [{ from: 'left-out', to: 'right-out' }];
    const sgRect = boxOf(INTRUSION_SG);

    const flat = routeGraph(nodes, edges);
    const flatEdge = flat.edges[0];
    expect(flatEdge).toBeDefined();
    expect(segmentsOf(flatEdge?.points ?? []).some(([a, b]) => segmentHitsRect(a, b, sgRect))).toBe(true);

    const compound = routeGraph(nodes, edges, [INTRUSION_SG]);
    expect(checkSubgraphs(compound.nodes, compound.subgraphs)).toEqual([]);
    expect(checkRoutes(compound.nodes, compound.edges, compound.subgraphs)).toEqual([]);
    const compoundEdge = compound.edges[0];
    expect(compoundEdge).toBeDefined();
    expect(segmentsOf(compoundEdge?.points ?? []).some(([a, b]) => segmentHitsRect(a, b, sgRect))).toBe(false);
  });

  it('reports a subgraph violation when a routed segment enters or nears an unrelated subgraph box', () => {
    const nodes: readonly RouteNode[] = [
      { height: COMPACT_H, id: 'in-1', width: COMPACT_W, x: -INTRUDE_CHILD_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'in-2', width: COMPACT_W, x: INTRUDE_CHILD_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'left-out', width: COMPACT_W, x: -INTRUDE_OUTSIDE_X_COLS * GRID_PITCH, y: GRID_PITCH },
      { height: COMPACT_H, id: 'right-out', width: COMPACT_W, x: INTRUDE_OUTSIDE_X_COLS * GRID_PITCH, y: GRID_PITCH },
    ];
    const invalid: RouteEdge & { readonly points: readonly { readonly x: number; readonly y: number }[] } = {
      from: 'left-out',
      points: [
        { x: -INTRUDE_OUTSIDE_X_COLS * GRID_PITCH + COMPACT_W / 2, y: GRID_PITCH },
        { x: INTRUDE_OUTSIDE_X_COLS * GRID_PITCH - COMPACT_W / 2, y: GRID_PITCH },
      ],
      to: 'right-out',
    };

    expect(checkRoutes(nodes, [invalid], [INTRUSION_SG]).some((violation) => violation.rule === 'subgraph')).toBe(true);
  });

  it('lays out, refines and routes tight single-child chains with merged subgraph-nodes cleanly', () => {
    const tightSubgraphs: readonly GraphSubgraph[] = [
      { id: 'sg:outer', label: 'outer', nodes: [], subgraphs: ['sg:merged'], url: 'https://example.org/outer' },
      { id: 'sg:merged', label: 'merged', node: 'ext:merged', nodes: [], parent: 'sg:outer', subgraphs: ['sg:leaf'], url: 'https://example.org/outer/merged' },
      { id: 'sg:leaf', label: 'leaf', nodes: ['ext:a', 'ext:b'], parent: 'sg:merged', subgraphs: [], url: 'https://example.org/outer/merged/leaf' },
    ];
    const nodes = [
      { height: BOX_H, id: 'post:out', width: BOX_W },
      { height: BOX_H, id: 'ext:merged', width: BOX_W },
      { height: BOX_H, id: 'ext:a', width: BOX_W },
      { height: BOX_H, id: 'ext:b', width: BOX_W },
    ];
    const edges: readonly RouteEdge[] = [
      { from: 'post:out', to: 'ext:merged' },
      { from: 'ext:merged', to: 'ext:a' },
      { from: 'post:out', to: 'ext:b' },
    ];

    const laidOut = layoutCompound(nodes, edges, tightSubgraphs, COMPOUND_GAP);
    expect(checkSubgraphs(laidOut.nodes, laidOut.subgraphs)).toEqual([]);

    const refined = refineLayout(laidOut.nodes, edges, COMPOUND_GAP, laidOut.subgraphs);
    expect(checkSubgraphs(refined.nodes, refined.subgraphs)).toEqual([]);

    const routed = routeGraph(refined.nodes, edges, refined.subgraphs);
    expect(checkSubgraphs(routed.nodes, routed.subgraphs)).toEqual([]);
    expect(checkRoutes(routed.nodes, routed.edges, routed.subgraphs)).toEqual([]);

    const mergedNode = routed.nodes.find((node) => node.id === 'ext:merged');
    const mergedSg = routed.subgraphs.find((sg) => sg.id === 'sg:merged');
    expect(mergedNode).toMatchObject({ height: mergedSg?.height, width: mergedSg?.width, x: mergedSg?.x, y: mergedSg?.y });
  });
});

describe('selecting nodes inside nested subgraphs', () => {
  const viewerNodes: readonly DrawnNode[] = [
    { height: COMPACT_H, id: 'node:outer', kind: 'repo', label: 'Outer Repo', lines: ['Outer Repo'], url: 'https://example.com/a', width: COMPACT_W, x: 100, y: 120 },
    { height: COMPACT_H, id: 'node:inner', kind: 'external', label: 'Inner Doc', lines: ['Inner Doc'], url: 'https://example.com/b/c', width: COMPACT_W, x: 240, y: 200 },
    { height: COMPACT_H, id: 'node:inner-2', kind: 'external', label: 'Inner Doc 2', lines: ['Inner Doc 2'], url: 'https://example.com/b/d', width: COMPACT_W, x: 360, y: 200 },
    { height: COMPACT_H, id: 'node:other-1', kind: 'external', label: 'Other 1', lines: ['Other 1'], url: 'https://other.org/1', width: COMPACT_W, x: 500, y: 120 },
    { height: COMPACT_H, id: 'node:other-2', kind: 'external', label: 'Other 2', lines: ['Other 2'], url: 'https://other.org/2', width: COMPACT_W, x: 500, y: 220 },
  ];
  const viewerEdges: readonly DrawnEdge[] = [
    { from: 'node:inner', hops: [], id: 'node:inner>node:outer', points: [{ x: 142, y: 120 }, { x: 198, y: 200 }], to: 'node:outer' },
  ];
  const viewerSubgraphs: readonly DrawnSubgraph[] = [
    {
      headerHeight: 14,
      headerWidth: 84,
      height: 224,
      id: 'sg:outer',
      label: 'example.com',
      nodes: ['node:outer'],
      subgraphs: ['sg:inner'],
      url: 'https://example.com',
      width: 392,
      x: 240,
      y: 150,
    },
    {
      headerHeight: 14,
      headerWidth: 42,
      height: 112,
      id: 'sg:inner',
      label: 'b',
      nodes: ['node:inner', 'node:inner-2'],
      parent: 'sg:outer',
      subgraphs: [],
      url: 'https://example.com/b',
      width: 252,
      x: 300,
      y: 200,
    },
    {
      headerHeight: 14,
      headerWidth: 70,
      height: 196,
      id: 'sg:other',
      label: 'other.org',
      nodes: ['node:other-1', 'node:other-2'],
      subgraphs: [],
      url: 'https://other.org',
      width: 140,
      x: 500,
      y: 170,
    },
  ];

  let host: HTMLDivElement | undefined;
  let root: Root | undefined;

  afterEach(() => {
    const mountedRoot = root;
    const mountedHost = host;
    root = undefined;
    host = undefined;
    if (mountedRoot !== undefined) {
      act(() => {
        mountedRoot.unmount();
      });
    }
    mountedHost?.remove();
  });

  it('computes related ancestor subgraphs and excludes unrelated subgraphs', () => {
    const related = relatedSubgraphs(new Set(['node:inner']), viewerSubgraphs);

    expect([...related].sort()).toEqual(['sg:inner', 'sg:outer']);
  });

  it('marks ancestor subgraphs data-related="true" and unrelated data-related="false" on selection in GraphViewer', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    host = container;
    const mounted = createRoot(container);
    root = mounted;
    await act(async () => {
      mounted.render(createElement(GraphViewer, { edges: viewerEdges, height: 400, nodes: viewerNodes, subgraphs: viewerSubgraphs, width: 650 }));
      await Promise.resolve();
    });

    const subgraphElement = (id: string): Element => {
      const found = container.querySelector(`[data-subgraph="${id}"]`);
      if (found === null) {
        throw new Error(`missing subgraph element ${id}`);
      }

      return found;
    };

    expect(subgraphElement('sg:outer').getAttribute('data-related')).toBeNull();
    expect(subgraphElement('sg:other').getAttribute('data-related')).toBeNull();

    const innerNode = container.querySelector('[data-node="node:inner"]');
    expect(innerNode).not.toBeNull();
    act(() => {
      innerNode?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(subgraphElement('sg:outer').getAttribute('data-related')).toBe('true');
    expect(subgraphElement('sg:inner').getAttribute('data-related')).toBe('true');
    expect(subgraphElement('sg:other').getAttribute('data-related')).toBe('false');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(subgraphElement('sg:outer').getAttribute('data-related')).toBeNull();
    expect(subgraphElement('sg:other').getAttribute('data-related')).toBeNull();
  });

  it('renders a merged subgraph-node once interactively and highlights its hierarchy on click', async () => {
    const mergedNodes: readonly DrawnNode[] = [
      { height: 140, id: 'node:merged', kind: 'external', label: 'MergedRepo', lines: ['MergedRepo'], url: 'https://example.org/merged', width: 224, x: 240, y: 170 },
      { height: COMPACT_H, id: 'node:child-a', kind: 'external', label: 'Child A', lines: ['Child A'], url: 'https://example.org/merged/a', width: COMPACT_W, x: 180, y: 190 },
      { height: COMPACT_H, id: 'node:child-b', kind: 'external', label: 'Child B', lines: ['Child B'], url: 'https://example.org/merged/b', width: COMPACT_W, x: 300, y: 190 },
      { height: COMPACT_H, id: 'node:post', kind: 'post', label: 'Post', lines: ['Post'], url: '/posts/p/', width: COMPACT_W, x: 80, y: 170 },
    ];
    const mergedEdges: readonly DrawnEdge[] = [
      { from: 'node:post', hops: [], id: 'node:post>node:merged', points: [{ x: 122, y: 170 }, { x: 128, y: 170 }], to: 'node:merged' },
    ];
    const mergedSubgraphs: readonly DrawnSubgraph[] = [
      { headerHeight: 16, headerWidth: 64, height: 196, id: 'sg:host', label: 'example.org', nodes: [], subgraphs: ['sg:merged'], url: 'https://example.org', width: 280, x: 240, y: 170 },
      { headerHeight: 16, headerWidth: 96, height: 140, id: 'sg:merged', label: 'MergedRepo', node: 'node:merged', nodes: ['node:child-a', 'node:child-b'], parent: 'sg:host', subgraphs: [], url: 'https://example.org/merged', width: 224, x: 240, y: 170 },
    ];

    expect([...relatedSubgraphs(new Set(['node:merged']), mergedSubgraphs)].sort()).toEqual(['sg:host', 'sg:merged']);

    const container = document.createElement('div');
    document.body.append(container);
    host = container;
    const mounted = createRoot(container);
    root = mounted;
    await act(async () => {
      mounted.render(createElement(GraphViewer, { edges: mergedEdges, height: 400, nodes: mergedNodes, subgraphs: mergedSubgraphs, width: 450 }));
      await Promise.resolve();
    });

    const nodeEls = container.querySelectorAll('[data-node="node:merged"]');
    expect(nodeEls).toHaveLength(1);
    const mergedEl = nodeEls[0];
    expect(mergedEl?.querySelector('[data-body="subgraph"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-marker]')).toHaveLength(0);
    act(() => {
      mergedEl?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(mergedEl?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-subgraph="sg:host"]')?.getAttribute('data-related')).toBe('true');
    expect(container.querySelector('[data-subgraph="sg:merged"]')?.getAttribute('data-related')).toBe('true');
  });
});

describe('subgraph tint and header contrast', () => {
  it('keeps AA text contrast for muted headers and normal text across six nested tint layers', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const muted = tokens[scheme].muted;
      const text = tokens[scheme].text;
      for (const page of schemePages[scheme]) {
        let background: string = page;
        for (let depth = 1; depth <= DEPTH_LIMIT; depth += 1) {
          background = compositeOver(muted, background, SUBGRAPH_TINT);
          expect(contrastRatio(muted, background), `${scheme} ${page} depth ${String(depth)} muted`).toBeGreaterThanOrEqual(minimumContrast.text);
          expect(contrastRatio(text, background), `${scheme} ${page} depth ${String(depth)} text`).toBeGreaterThanOrEqual(minimumContrast.text);
          for (const vision of VISIONS) {
            expect(contrastRatio(simulate(muted, vision), simulate(background, vision)), `${scheme} ${page} depth ${String(depth)} ${vision}`).toBeGreaterThanOrEqual(minimumContrast.graphic);
          }
        }
      }
    }
  });

  it('keeps AA graphic contrast for external and repo node outlines inside nested subgraphs', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const muted = tokens[scheme].muted;
      for (const page of schemePages[scheme]) {
        let background: string = page;
        for (let depth = 1; depth <= SUBGRAPH_CONTENT_DEPTH; depth += 1) {
          background = compositeOver(muted, background, SUBGRAPH_TINT);
          for (const kind of ['external', 'repo'] as const) {
            expect(contrastRatio(kindColours[kind][scheme], background), `${scheme} ${page} depth ${String(depth)} ${kind}`).toBeGreaterThanOrEqual(minimumContrast.graphic);
          }
        }
      }
    }
  });
});

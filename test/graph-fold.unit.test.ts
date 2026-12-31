import { describe, expect, it } from 'vitest';

import type { GraphDrawing } from '../src/lib/graph-drawing-view';
import { foldedMap, foldsOf, visibleBounds } from '../src/lib/graph-fold';
import type { SelectableSubgraph } from '../src/lib/graph-selection';

const pair = (from: string, to: string) => ({ from, to });
const links = [pair('a', 'b'), pair('c', 'a'), pair('a', 'c'), pair('b', 'd'), pair('shared', 'b'), pair('a', 'shared')];

describe('branches with only one way out', () => {
  it('counts distinct neighbours in either direction and never hides a bridge, a pair or an isolate', () => {
    const edges = [...links, pair('e', 'f')];
    const { owner, counts } = foldsOf(edges, [], 1);
    expect(owner).toEqual(new Map([['c', 'a'], ['d', 'b']]));
    expect(counts).toEqual(new Map([['a', 1], ['b', 1]]));
    expect(foldsOf(edges.toReversed(), [], 1)).toEqual({ counts, owner });
  });

  it('keeps a nested branch together at its only external link, counting its internal nodes once', () => {
    const groups: SelectableSubgraph[] = [
      { id: 'host', node: 'root', nodes: [], subgraphs: ['path'] },
      { id: 'path', nodes: ['x', 'y'], subgraphs: [] },
    ];
    const edges = [...links, pair('a', 'root'), pair('root', 'x'), pair('x', 'y'), pair('y', 'root')];
    const { owner, counts } = foldsOf(edges, groups, 1);
    const members = ['c', 'root', 'x', 'y'];
    expect(counts.get('a')).toBe(members.length);
    for (const id of ['root', 'x', 'y']) {
      expect(owner.get(id)).toBe('a');
    }
    expect(foldsOf(edges, groups.toReversed(), 1)).toEqual({ counts, owner });
    expect(foldsOf([...edges, pair('b', 'x')], groups, 1).owner).toEqual(new Map([['c', 'a'], ['d', 'b']]));
  });

  it('leaves the better connected sibling visible when two groups share a single link', () => {
    const groups = [{ id: 'first', nodes: ['a', 'b', 'c'], subgraphs: [] }, { id: 'second', nodes: ['x', 'y'], subgraphs: [] }];
    const edges = [pair('a', 'b'), pair('a', 'c'), pair('x', 'a'), pair('x', 'y')];
    const result = foldsOf(edges, groups, 1);
    expect(result.owner).toEqual(new Map([['b', 'a'], ['c', 'a'], ['x', 'a'], ['y', 'a']]));
    expect(foldsOf(edges.toReversed(), groups.toReversed(), 1)).toEqual(result);
  });

  it('keeps a linked prefix and its contents together when the prefix is the box', () => {
    const groups = [
      { id: 'host', node: 'root', nodes: [], subgraphs: ['path'] },
      { id: 'path', nodes: ['x', 'y'], subgraphs: [] },
    ];
    const edges = [pair('a', 'root'), pair('b', 'root'), pair('root', 'x'), pair('x', 'y')];
    expect(foldsOf(edges, groups, 1).owner).toEqual(new Map([['a', 'root'], ['b', 'root']]));
  });

  it('leaves a hub open when it would hide fewer nodes than the minimum', () => {
    const edges = [...links, pair('a', 'x'), pair('a', 'y')];
    const hidden = ['c', 'x', 'y'];
    expect(foldsOf(edges, [], hidden.length).counts).toEqual(new Map([['a', hidden.length]]));
    const result = foldsOf(edges, [], hidden.length + 1);
    expect(result.owner.has('a')).toBe(false);
    expect(result.owner.has('x')).toBe(false);
    expect(result.counts.has('a')).toBe(false);
  });

  it('assigns singly cited papers to their citing pages and leaves a shared paper visible', () => {
    const group = { id: 'papers', nodes: ['first', 'second', 'shared'], subgraphs: [] };
    const edges = [pair('guide', 'first'), pair('post', 'second'), pair('guide', 'shared'), pair('post', 'shared')];
    const { owner } = foldsOf(edges, [group], 1);
    expect(owner).toEqual(new Map([['first', 'guide'], ['second', 'post']]));
  });
});

const nodes: GraphDrawing['nodes'] = [
  { id: 'a', x: 100, y: 200 }, { id: 'b', x: 500, y: 200 }, { id: 'c', x: 300, y: 100 }, { id: 'd', x: 300, y: 400 }, { id: 'e', x: 100, y: 400 },
].map(({ id, x, y }) => ({
  height: 56, id, kind: 'tag', label: id, lines: [id], url: `/tags/${id}`, width: 140, x, y,
}));
const map: GraphDrawing = {
  edges: [
    { from: 'a', hops: [{ x: 300, y: 200 }], id: 'a>b', points: [{ x: 170, y: 200 }, { x: 430, y: 200 }], to: 'b' },
    { from: 'c', hops: [], id: 'c>d', points: [{ x: 300, y: 128 }, { x: 300, y: 372 }], to: 'd' },
    { from: 'd', hops: [], id: 'd>e', points: [{ x: 230, y: 400 }, { x: 170, y: 400 }], to: 'e' },
  ],
  height: 700,
  nodes,
  subgraphs: [],
  width: 800,
};

describe('the visible map', () => {
  it('keeps positions and removes jumps over hidden links, then restores the exact original drawing', () => {
    const folds = foldsOf(map.edges, [], 1);
    const folded = foldedMap(map, folds, new Set());
    expect(folded.nodes.map(({ id }) => id)).toEqual(['a', 'b', 'd']);
    expect(folded.edges).toEqual([{ ...map.edges[0], hops: [] }]);
    expect(folded.nodes.every((node) => map.nodes.includes(node))).toBe(true);
    expect(visibleBounds(folded).top).toBeGreaterThan(visibleBounds(map).top);
    expect(foldedMap(map, folds, new Set(['d']))).toBe(map);
    expect(map.edges[0]?.hops).toHaveLength(1);
  });

  it('removes empty boxes and lifts the surviving child into the nearest remaining group', () => {
    const box = { headerHeight: 14, headerWidth: 42, height: 600, label: 'Group', url: '/', width: 700, x: 350, y: 300 };
    const drawing = {
      ...map,
      edges: [
        ...map.edges,
        { from: 'a', hops: [], id: 'a>e', points: [{ x: 100, y: 228 }, { x: 100, y: 372 }], to: 'e' },
        { from: 'b', hops: [], id: 'b>d', points: [{ x: 500, y: 228 }, { x: 500, y: 400 }, { x: 370, y: 400 }], to: 'd' },
      ],
      subgraphs: [
        { ...box, id: 'host', nodes: ['b'], subgraphs: ['path'] },
        { ...box, id: 'path', nodes: ['a', 'c'], parent: 'host', subgraphs: [] },
      ],
    };
    const folds = foldsOf(drawing.edges, drawing.subgraphs, 1);
    const folded = foldedMap(drawing, folds, new Set());
    expect(folded.subgraphs).toMatchObject([{ id: 'host', nodes: ['b', 'a'], subgraphs: [] }]);
    expect(folded.subgraphs[0]?.width).toBeLessThan(box.width);
    expect(foldedMap(drawing, folds, new Set(['d']))).toBe(drawing);
  });
});

import { describe, expect, it } from 'vitest';

import { layoutInBrowser } from '../src/lib/graph-browser';
import { validGeometry, widenedBounds } from '../src/lib/graph-browser-reuse';
import type { Limits } from '../src/lib/graph-browser-reuse';
import { NoFreeTracks, routeMissing, selfClean } from '../src/lib/graph-browser-route';
import type { GraphGeometry } from '../src/lib/graph-drawing-view';
import { HOP_RADIUS, hopsOf } from '../src/lib/graph-hops';
import { SUBGRAPH_HEADER_HEIGHT, headerWidthOf } from '../src/lib/graph-compound';
import { NODE_SIZES } from '../src/lib/graph-label';
import { detourBound } from '../src/lib/graph-route';
import { checkRoutes, checkSharedGrid, edgeKey, polylineLength } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';

const width = NODE_SIZES.tag.width;
const box = (id: string, x: number) => ({ ...NODE_SIZES.tag, id, x, y: 2 * width });
const columns = 4;
const centre = columns * width;
const left = box('left', width);
const right = box('right', 2 * centre - width);
const between = box('between', centre);
const job = { from: left.id, to: right.id };
const placement: GraphGeometry = {
  bounds: { bottom: centre, left: 0, right: 2 * centre, top: 0 },
  edges: [],
  nodes: [left, right, between],
  subgraphs: [],
};

/* A column of posts beside the one small topic they all link to. The nearest posts are routed first, and their links wrap round the topic and close off the ports the last ones need. */
const pitches = (count: number): number => count * GRID_PITCH;
const LEAVES = 26;
const ROW = 22;
const MARGIN = 100;
const HUB_GAP = 48;
/* A displaced link is searched for again, so allow each link several searches on a shared runner that is many times slower than an idle one. */
const MILLISECONDS_PER_LINK = 1000;
/* A link that has to pass several groups searches a much larger area than one in the crowd. */
const MILLISECONDS_PER_LONG_LINK = 30_000;
const hub = { ...NODE_SIZES.topic, id: 'hub', x: pitches(2 * MARGIN - HUB_GAP), y: pitches(MARGIN) };
const column = (length: number) => Array.from({ length }, (_, row) => ({ ...NODE_SIZES.post, id: `leaf-${String(row)}`, x: pitches(2 * MARGIN), y: pitches(MARGIN + row * ROW) }));
const crowd = (length: number): GraphGeometry => ({
  bounds: { bottom: pitches(2 * MARGIN + length * ROW), left: 0, right: pitches(length * ROW), top: 0 },
  edges: [],
  nodes: [hub, ...column(length)],
  subgraphs: [],
});
const spokesOf = (length: number) => column(length).map(({ id }) => ({ from: id, to: hub.id }));
const crowded = crowd(LEAVES);
const spokes = spokesOf(LEAVES);
const drawn = (from: GraphGeometry, edges: GraphGeometry['edges']): GraphGeometry => ({
  ...from, bounds: { ...from.bounds, ...edges.reduce<Limits>((limits, { points }) => widenedBounds(limits, points), from.bounds) }, edges,
});

describe('routing in the browser', () => {
  it('moves earlier links aside when they have closed off every free port of a busy node', () => {
    const routes = [...routeMissing(crowded, spokes)];
    expect(routes.map(edgeKey).sort()).toEqual(spokes.map(edgeKey).sort());
    expect(validGeometry(drawn(crowded, routes))).toBe(true);
    expect(routes.every((route) => selfClean(route.points))).toBe(true);
    const hops = hopsOf(routes.map((route) => ({ id: edgeKey(route), points: route.points })));
    const diameter = 2 * HOP_RADIUS;
    for (let i = 0; i < hops.length; i += 1) {
      const first = hops[i];
      for (let j = i + 1; j < hops.length; j += 1) {
        const second = hops[j];
        if (first && second) {
          expect(Math.hypot(second.at.x - first.at.x, second.at.y - first.at.y)).toBeGreaterThanOrEqual(diameter);
        }
      }
    }
  }, LEAVES * MILLISECONDS_PER_LINK);

  it('rejects self-crossing loops and non-adjacent runs closer than the track clearance', () => {
    const clean = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 60, y: 20 },
      { x: 60, y: 60 },
    ];
    const loop = [
      { x: 0, y: 40 },
      { x: 80, y: 40 },
      { x: 100, y: 20 },
      { x: 100, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 80 },
    ];
    const hairpin = [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 44, y: 4 },
      { x: 40, y: 8 },
      { x: 0, y: 8 },
    ];
    expect(selfClean(clean)).toBe(true);
    expect(selfClean(loop)).toBe(false);
    expect(selfClean(hairpin)).toBe(false);
  });

  it('goes round a group wider than the detour the gap between two nodes allows', () => {
    const middle = pitches(2 * MARGIN);
    const above = box('above', middle);
    const below = { ...box('below', middle), y: above.y + pitches(MARGIN) };
    const children = ['first', 'second'].map((id, index) => ({ ...box(id, middle + 2 * width * index), y: (above.y + below.y) / 2 }));
    const wall = {
      headerHeight: SUBGRAPH_HEADER_HEIGHT, headerWidth: headerWidthOf('Wall'), height: pitches(MARGIN / 2), id: 'wall', nodes: children.map(({ id }) => id), subgraphs: [], width: middle, x: middle, y: (above.y + below.y) / 2,
    };
    const link = { from: above.id, to: below.id };
    const walled: GraphGeometry = { bounds: { bottom: below.y + pitches(MARGIN), left: 0, right: 2 * middle, top: 0 }, edges: [], nodes: [above, below, ...children], subgraphs: [wall] };
    const routes = [...routeMissing(walled, [link])];
    expect(polylineLength(routes[0]?.points ?? [])).toBeGreaterThan(detourBound(above, below));
    expect(validGeometry(drawn(walled, routes))).toBe(true);
  });

  const shortSides = Object.values({ narrow: 60, medium: 80, wide: 120 });
  it.each(shortSides)('goes round two staggered groups in turn when the short way past each is %i pitches', (short) => {
    const long = 2 * MARGIN;
    const sides = [-1, 1];
    const middle = pitches(2 * long);
    const step = pitches(MARGIN / 2);
    const above = box('above', middle);
    const below = { ...box('below', middle), y: above.y + (sides.length + 2) * step };
    // The first wall is open sooner on the left and the second on the right, so the way round has to cross back between them.
    const walls = sides.map((side, index) => {
      const id = `wall-${String(index)}`;
      const y = above.y + (index + 1) * step + step / 2;
      const x = middle + side * pitches(long - short) / 2;

      return {
        children: sides.map((end) => ({ ...box(`${id}${end < 0 ? '-left' : '-right'}`, x + end * width), y })),
        group: {
          headerHeight: SUBGRAPH_HEADER_HEIGHT, headerWidth: headerWidthOf('Wall'), height: 2 * NODE_SIZES.tag.height, id, nodes: [`${id}-left`, `${id}-right`], subgraphs: [], width: width + pitches(long + short), x, y,
        },
      };
    });
    const staggered: GraphGeometry = {
      bounds: { bottom: below.y + step, left: 0, right: 2 * middle, top: 0 }, edges: [], nodes: [above, below, ...walls.flatMap(({ children }) => children)], subgraphs: walls.map(({ group }) => group),
    };
    const routes = [...routeMissing(staggered, [{ from: above.id, to: below.id }])];
    expect(validGeometry(drawn(staggered, routes))).toBe(true);
  }, MILLISECONDS_PER_LONG_LINK);

  it('clears the middle box on the shared grid with only the four turns needed to go round it', () => {
    const routes = [...routeMissing(placement, [job])];
    expect(routes).toHaveLength(1);
    expect(checkRoutes(placement.nodes, routes)).toEqual([]);
    expect(checkSharedGrid(routes, GRID_PITCH)).toEqual([]);
    const [route] = routes;
    const fourTurns = 4;
    expect(route?.points).toHaveLength(fourTurns + 2);
    expect(polylineLength(route?.points ?? [])).toBeLessThanOrEqual(detourBound(left, right));
  });

  it('continues around previously occupied tracks and ports and returns only the missing routes', () => {
    const horizontal = { from: left.id, to: between.id };
    const occupied = [...routeMissing(placement, [horizontal])];
    expect(occupied[0]?.points).toHaveLength(2);
    const added = [...routeMissing({ ...placement, edges: occupied }, [horizontal, job])];
    expect(added.map(({ from, to }) => ({ from, to }))).toEqual([job]);
    expect(checkRoutes(placement.nodes, [...occupied, ...added])).toEqual([]);
  });

  it('replays a saved join before routing the next edge and reports an exhausted search', () => {
    const horizontal = { from: left.id, to: between.id };
    const options = { alternatives: 80, bend: 7, budget: 700, crossing: 48, distance: 1.2 };
    const edges = [horizontal, job];
    const routes = [...routeMissing(placement, edges, options)];
    const [saved] = routes;
    const replayed = [...routeMissing(placement, edges, {
      ...options,
      memo: (edge, _reverse, solve) => edge === horizontal ? saved?.points : solve(),
    })];
    expect(replayed).toEqual(routes);
    expect(() => [...routeMissing(placement, edges, { ...options, memo: () => undefined })]).toThrow(NoFreeTracks);
  });

  it('gives up once its searches have followed more rays than its patience allows', () => {
    const options = { alternatives: 32, bend: 6, budget: 400, crossing: 10, distance: 1.55, patience: 0 };
    const tooMany = LEAVES + 2;
    expect(() => [...routeMissing(crowd(tooMany), spokesOf(tooMany), options)]).toThrow(/gave up after \d+ rays/u);
    // Even then one link may run every search it has.
    expect([...routeMissing(crowded, spokes.slice(0, 1), options)]).toHaveLength(1);
  }, LEAVES * MILLISECONDS_PER_LINK);

  it('enlarges a tight map for a detour without shifting any previous tracks', async () => {
    const height = NODE_SIZES.tag.height;
    const seed = {
      ...placement,
      bounds: { ...placement.bounds, bottom: height },
      nodes: placement.nodes.map((node) => ({ ...node, y: height / 2 })),
    };
    const result = await layoutInBrowser({
      edges: [{ ...job, kind: 'parent' }],
      nodes: seed.nodes.map(({ id }) => ({ id, kind: 'tag', label: id, url: `/tags/${id}/` })),
      subgraphs: [],
    }, { seed });
    expect(result.source).toBe('server');
    expect(result.geometry.bounds.bottom).toBeGreaterThan(height);
    expect(result.geometry.nodes).toEqual(seed.nodes);
    expect(checkSharedGrid(result.geometry.edges, GRID_PITCH)).toEqual([]);
  });
});

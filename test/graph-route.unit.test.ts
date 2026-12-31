import { describe, expect, it } from 'vitest';

import { LEAST_CHANNEL_TRACKS, channelGap } from '../src/lib/graph-drawing';
import { BOX_HEIGHT, BOX_WIDTH, MIN_GAP, layoutForce } from '../src/lib/graph-force';
import { BEND_PENALTY } from '../src/lib/graph-route-search';
import { CROSSING_WEIGHT, DETOUR_ALLOWANCE, EXHAUSTIVE_EDGE_LIMIT, MAX_DETOUR_RATIO, detourBound, routeGraph, routeInEveryOrder } from '../src/lib/graph-route';
import { bundleRoutes } from '../src/lib/graph-route-bundle';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { MIN_BEND_SPACING, NODE_CLEARANCE, TRACK_CLEARANCE, bendDegrees, boxOf, checkRoutes, checkSharedGrid, countCrossings, edgeKey, octileDistance, polylineLength } from '../src/lib/graph-route-check';
import type { RouteEdge, RouteNode } from '../src/lib/graph-route-check';

const TOLERANCE = 1e-6;

/* The seed of the graphs that probe how many routing orders each pass tries. */
const EXHAUSTIVE_SEED = 12;

/* One octant, the only turn a routed edge may make at a bend, in degrees. */
const OCTANT = 45;

/* The time a test that runs complete routings of a generated graph may take: each routes the graph twice, or up to twice per routing order for the exhaustive fixtures, which on a slow runner sharing its cores with the other turbo tasks runs well past vitest's default. */
const ROUTING_TEST_TIMEOUT = { timeout: 60_000 };

/** A site-sized box at a place given as `{ x, y }`. */
const box = (id: string, at: { readonly x: number; readonly y: number }): RouteNode => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH, x: at.x, y: at.y });

/* Two-track boxes, positioned in pitches. */
const smallBox = (id: string, x: number, y: number): RouteNode => ({ height: 2 * GRID_PITCH, id, width: 2 * GRID_PITCH, x: x * GRID_PITCH, y: y * GRID_PITCH });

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

/* A random graph laid out by the site's own force layout with `gap` between boxes, by default the force layout's own least gap (`MIN_GAP`). */
function randomGraph(seed: number, size: { readonly nodes: number; readonly edges: number }, gap = MIN_GAP): { readonly nodes: readonly RouteNode[]; readonly edges: readonly RouteEdge[] } {
  const random = generator(seed);
  const ids = Array.from({ length: size.nodes }, (_, index) => `n${String(index)}`);
  const pairs = new Map<string, RouteEdge>();
  const attempts = size.edges * size.nodes * size.nodes;
  for (let tries = 0; pairs.size < size.edges && tries < attempts; tries += 1) {
    const a = ids[Math.floor(random() * size.nodes)];
    const b = ids[Math.floor(random() * size.nodes)];
    if (a !== undefined && b !== undefined && a !== b) {
      pairs.set(a < b ? `${a}|${b}` : `${b}|${a}`, { from: a, to: b });
    }
  }
  const edges = [...pairs.values()];
  const layout = layoutForce(ids.map((id) => ({ height: BOX_HEIGHT, id, width: BOX_WIDTH })), edges, { gap });

  return {
    edges,
    nodes: ids.map((id) => {
      const at = layout.centres.get(id);
      if (at === undefined) {
        throw new Error(`no centre for ${id}`);
      }

      return box(id, at);
    }),
  };
}

/* The shortest octilinear distance between two boxes with nothing in the way: no route can be shorter. */
function lowerBound(a: RouteNode, b: RouteNode): number {
  const one = boxOf(a);
  const two = boxOf(b);

  return octileDistance({ x: Math.max(0, one.left - two.right, two.left - one.right), y: 0 }, { x: 0, y: Math.max(0, one.top - two.bottom, two.top - one.bottom) });
}

function permutations(count: number): number[][] {
  return count === 0 ? [[]] : permutations(count - 1).flatMap((rest) => Array.from({ length: count }, (_, at) => [...rest.slice(0, at), count - 1, ...rest.slice(at)]));
}

describe('the grid pitch', () => {
  it('keeps adjacent diagonal tracks at the track clearance and puts no vertex inside a node clearance', () => {
    expect(GRID_PITCH / Math.SQRT2).toBeGreaterThanOrEqual(TRACK_CLEARANCE);
    expect(GRID_PITCH).toBeGreaterThan(NODE_CLEARANCE);
  });

  it('makes the shortest segment the router can draw, one grid step, at least the bend spacing', () => {
    expect(GRID_PITCH).toBeGreaterThanOrEqual(MIN_BEND_SPACING);
  });

  it('divides the half-sizes of the site boxes', () => {
    expect(Number.isInteger(BOX_WIDTH / 2 / GRID_PITCH)).toBe(true);
    expect(Number.isInteger(BOX_HEIGHT / 2 / GRID_PITCH)).toBe(true);
  });

  it('weighs a crossing at least as much as going round one site box', () => {
    expect(CROSSING_WEIGHT * GRID_PITCH).toBeGreaterThanOrEqual(BOX_WIDTH + BOX_HEIGHT);
  });
});

/* The least straight stub the router leaves between a port and its first turn is half a grid pitch. */
const HALF = 2;

describe('routeGraph', () => {
  const step = BOX_WIDTH + GRID_PITCH;
  const rise = BOX_HEIGHT + GRID_PITCH;

  it('routes an edge with nothing in the way at the shortest octilinear distance between the boxes', () => {
    const result = routeGraph([box('a', { x: 0, y: 0 }), box('b', { x: 0, y: 140 })], [{ from: 'a', to: 'b' }]);
    const [a, b] = result.nodes;

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(a === undefined || b === undefined ? Number.NaN : polylineLength(result.edges[0]?.points ?? []) - lowerBound(a, b)).toBeCloseTo(0);
  });

  it('charges a bend a fixed length, so an unobstructed offset pair is routed with no more than a stub, a diagonal and a stub', () => {
    const offsetPitches = 6;
    const result = routeGraph([box('a', { x: 0, y: 0 }), box('b', { x: BOX_WIDTH + offsetPitches * GRID_PITCH, y: BOX_HEIGHT + offsetPitches * GRID_PITCH })], [{ from: 'a', to: 'b' }]);
    const bends = Math.max(0, (result.edges[0]?.points.length ?? 0) - 2);

    expect(BEND_PENALTY).toBeGreaterThan(0);
    expect(bends).toBeLessThanOrEqual(2);
  });

  it('leaves and enters offset boxes strictly perpendicularly for at least half a grid pitch before turning onto the shared octilinear grid', () => {
    const offsetPitches = 6;
    const result = routeGraph([box('a', { x: 0, y: 0 }), box('b', { x: BOX_WIDTH + offsetPitches * GRID_PITCH, y: BOX_HEIGHT + offsetPitches * GRID_PITCH })], [{ from: 'a', to: 'b' }]);
    const points = result.edges[0]?.points ?? [];
    const [start, second] = points;
    const [end, penultimate] = [...points].reverse();

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
    expect(start !== undefined && second !== undefined && (start.x === second.x || start.y === second.y)).toBe(true);
    expect(end !== undefined && penultimate !== undefined && (end.x === penultimate.x || end.y === penultimate.y)).toBe(true);
    expect(start !== undefined && second !== undefined ? Math.hypot(second.x - start.x, second.y - start.y) : 0).toBeGreaterThanOrEqual(GRID_PITCH / HALF);
    expect(end !== undefined && penultimate !== undefined ? Math.hypot(end.x - penultimate.x, end.y - penultimate.y) : 0).toBeGreaterThanOrEqual(GRID_PITCH / HALF);
  });

  it('goes round a node in the way rather than through it', () => {
    const result = routeGraph([box('a', { x: 0, y: 0 }), box('b', { x: 0, y: 280 }), box('c', { x: 0, y: 140 })], [{ from: 'a', to: 'b' }]);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(result.edges[0]?.points.length).toBeGreaterThan(['start', 'end'].length);
  });

  it('separates parallel edges into tracks at the clearance', () => {
    /* Two rows of boxes a quarter of a box width apart and half a box height between rows, with a box between and in line with neither, so every edge between the rows runs in the channels round it. */
    const spacing = { across: 1.25, down: 1.5 };
    const across = BOX_WIDTH * spacing.across;
    const down = BOX_HEIGHT * spacing.down;
    const nodes = [box('a', { x: 0, y: 0 }), box('b', { x: 2 * across, y: 0 }), box('c', { x: 0, y: 2 * down }), box('d', { x: 2 * across, y: 2 * down }), box('m', { x: across, y: down })];
    const result = routeGraph(nodes, [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }, { from: 'a', to: 'd' }]);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
  });

  it.each([-1, 1])('bundles offset diagonals without extra bends or distance, horizontal direction %i', (sign) => {
    /* Each diagonal can slide between two vertical legs. The shortest paths are tied, but the first paths found leave unused tracks between them. */
    const across = 8;
    const down = 24;
    const gap = 3;
    const nodes = [smallBox('a', 0, 0), smallBox('b', sign * across, down), smallBox('c', gap, 0), smallBox('d', gap + sign * across, down)];
    const result = routeGraph(nodes, [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }]);
    const [first, second] = result.edges.map(({ points }) => {
      expect(bendDegrees(points)).toEqual([OCTANT, OCTANT]);
      expect(polylineLength(points)).toBeCloseTo(GRID_PITCH * (down - 2 + across * (Math.SQRT2 - 1)));
      const bend = points[1];

      return bend === undefined ? Number.NaN : (bend.x - sign * bend.y) / Math.SQRT2;
    });
    expect(Math.abs((first ?? Number.NaN) - (second ?? Number.NaN))).toBeCloseTo(GRID_PITCH);
    expect(result.stats.crossings).toBe(0);
    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
  });

  it.each([false, true])('moves a short step earlier to bring incoming diagonals together, reversed %s', (reverse) => {
    /* The step has no vertical neighbour to aim for. Its outgoing diagonal has a neighbour all the way back to the start of the lower diagonal. */
    const layout = { across: 10, down: 14, gap: 4, jog: 5, source: -7 };
    const { across, down, gap, jog, source } = layout;
    const nodes = [smallBox('a', source, 0), smallBox('b', source, -gap), { ...smallBox('c', across, down + 1), width: gap * GRID_PITCH }];
    const point = (x: number, y: number) => ({ x: x * GRID_PITCH, y: y * GRID_PITCH });
    const offset = Math.SQRT2;
    const port = across + 1;
    const lower = { from: 'a', points: [point(source + 1, 0), point(0, 0), point(across, across), point(across, down)], to: 'c' };
    const path = [point(source + 1, -gap), point(2 * offset - gap, -gap), point(jog, jog - 2 * offset), point(jog, jog - offset), point(port, port - offset), point(port, down)];
    const upper = reverse ? { from: 'c', points: path.toReversed(), to: 'b' } : { from: 'b', points: path, to: 'c' };
    const edges = [lower, upper];
    expect(checkRoutes(nodes, edges)).toEqual([]);
    const bundled = bundleRoutes(nodes, edges, []);
    const moved = bundled[1]?.points ?? [];
    expect(moved[2]?.x).toBeCloseTo(0);
    expect(moved[3]?.x).toBeCloseTo(0);
    expect(moved[0]).toEqual(upper.points[0]);
    expect(moved.at(-1)).toEqual(upper.points.at(-1));
    expect(bendDegrees(moved)).toEqual(bendDegrees(upper.points));
    expect(polylineLength(moved)).toBeCloseTo(polylineLength(upper.points));
    expect(checkRoutes(nodes, bundled)).toEqual([]);
    expect(checkSharedGrid(bundled, GRID_PITCH, { origin: { x: 0, y: 0 } })).toEqual([]);
  });

  it.each([false, true])('closes a one-track gap only if both neighbours can slide together, blocked %s', (blocked) => {
    /* The first diagonal starts hard against its port. Moving only the middle one would gain a neighbour on one side and lose just as much on the other. */
    const layout = { across: 10, down: 24, gap: 3, lane: 5, near: 21, row: 6 };
    const { across, down, gap, lane, near, row } = layout;
    const point = (x: number, y: number) => ({ x: x * GRID_PITCH, y: y * GRID_PITCH });
    const diagonal = (id: string, x: number, track: number, { start = 1, end = down } = {}) => {
      const y = x + track * Math.SQRT2;

      return {
        edge: { from: id, points: [point(x, start), point(x, y), point(x + across, y + across), point(x + across, end - 1)], to: id + 'end' },
        nodes: [smallBox(id, x, start - 1), smallBox(id + 'end', x + across, end)],
      };
    };
    const paths = [diagonal('a', 0, lane, { start: row }), diagonal('b', gap, lane - 2), diagonal('c', 2 * gap, lane - 2 - 1, { end: blocked ? near : down })];
    const nodes = paths.flatMap((path) => path.nodes);
    const edges = paths.map((path) => path.edge);
    expect(checkRoutes(nodes, edges)).toEqual([]);
    const bundled = bundleRoutes(nodes, edges, []);
    if (blocked) {
      expect(bundled).toEqual(edges);

      return;
    }
    for (const [i, edge] of bundled.entries()) {
      const bend = edge.points[1];
      expect(((bend?.y ?? Number.NaN) - (bend?.x ?? Number.NaN)) / Math.SQRT2).toBeCloseTo((lane - i) * GRID_PITCH);
      expect(polylineLength(edge.points)).toBeCloseTo(polylineLength(edges[i]?.points ?? []));
      expect(bendDegrees(edge.points)).toEqual([OCTANT, OCTANT]);
    }
    expect(checkRoutes(nodes, bundled)).toEqual([]);
    expect(checkSharedGrid(bundled, GRID_PITCH, { origin: { x: 0, y: 0 } })).toEqual([]);
  });

  it('leaves otherwise movable diagonals alone when bundling would move a crossing', () => {
    const layout = { across: 8, down: 24, gap: 3, margin: 5, row: 17, track: 10 };
    const { across, down, gap, margin, row, track } = layout;
    const right = across + gap + margin;
    const nodes = [smallBox('a', 0, 0), smallBox('b', across, down), smallBox('c', gap, 0), smallBox('d', gap + across, down), smallBox('e', -margin, row), smallBox('f', right, row)];
    const point = (x: number, y: number) => ({ x: x * GRID_PITCH, y: y * GRID_PITCH });
    const diagonal = (x: number, lane: number) => {
      const start = x + lane * Math.SQRT2;

      return [point(x, 1), point(x, start), point(x + across, start + across), point(x + across, down - 1)];
    };
    const free = [{ from: 'a', points: diagonal(0, track), to: 'b' }, { from: 'c', points: diagonal(gap, track - gap), to: 'd' }];
    const crossed = [...free, { from: 'e', points: [point(1 - margin, row), point(right - 1, row)], to: 'f' }];

    expect(checkRoutes(nodes, crossed)).toEqual([]);
    expect(countCrossings(crossed.map(({ points }) => points))).toBe(2);
    expect(bundleRoutes(nodes, free, [])).not.toEqual(free);
    expect(bundleRoutes(nodes, crossed, [])).toEqual(crossed);
  });

  it('reroutes an adjacent non-crossing blocker when a corner corridor pinches two crossing edges', () => {
    /* Coordinates in grid steps relative to `src`: `src -> near` routes first round the corner obstacle, leaving a one-cell pinch unless pair rerouting shifts it out by one track. Six edges force the heuristic order past `EXHAUSTIVE_EDGE_LIMIT`. */
    const at = {
      blocker: { x: 1, y: -11 },
      far: { x: 76, y: -37 },
      lower: { x: 23, y: -9 },
      mid: { x: 24, y: -19 },
      theory: { x: 46, y: -30 },
    };
    const place = (id: string, offset: { readonly x: number; readonly y: number }): RouteNode => box(id, { x: offset.x * GRID_PITCH, y: offset.y * GRID_PITCH });
    const nodes = [
      box('src', { x: 0, y: 0 }),
      place('blocker', at.blocker),
      place('lower', at.lower),
      place('mid', at.mid),
      place('theory', at.theory),
      place('far', at.far),
    ];
    const edges: readonly RouteEdge[] = [
      { from: 'src', to: 'lower' },
      { from: 'src', to: 'mid' },
      { from: 'theory', to: 'src' },
      { from: 'src', to: 'far' },
      { from: 'mid', to: 'theory' },
      { from: 'theory', to: 'far' },
    ];
    const result = routeGraph(nodes, edges);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
    expect(result.stats.crossings).toBe(0);
  });

  it('refuses an edge to an unknown node, a loop, a repeated pair and a box off the grid', () => {
    const a = box('a', { x: 0, y: 0 });
    const b = box('b', { x: 0, y: 140 });

    expect(() => routeGraph([a], [{ from: 'a', to: 'z' }])).toThrow(/a>z names a node/u);
    expect(() => routeGraph([a], [{ from: 'a', to: 'a' }])).toThrow(/a>a joins a node to itself/u);
    expect(() => routeGraph([a, b], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }])).toThrow(/same two nodes/u);
    expect(() => routeGraph([{ ...a, width: GRID_PITCH }], [])).toThrow(/multiple of the grid pitch/u);
  });

  it('fails loudly, naming the edge, when a node is sealed in by others', () => {
    const columns = [-1, 0, 1];
    const ring = columns.flatMap((column) => [box(`top${String(column)}`, { x: column * step, y: -rise }), box(`bottom${String(column)}`, { x: column * step, y: rise })]);
    const far = { x: 0, y: rise * columns.length * 2 };
    const nodes = [box('a', { x: 0, y: 0 }), box('left', { x: -step, y: 0 }), box('right', { x: step, y: 0 }), ...ring, box('z', far)];

    expect(() => routeGraph(nodes, [{ from: 'a', to: 'z' }])).toThrow(/no octilinear route .* a>z/u);
  });

  it('refuses boxes that touch once snapped to the grid', () => {
    expect(() => routeGraph([box('a', { x: 0, y: 0 }), box('b', { x: BOX_WIDTH, y: 0 })], [])).toThrow(/touch or overlap/u);
  });
});

/* The site's least layout gap. Crossings against straight lines are a claim about the drawing the site makes, so they are judged at its spacing; exact slots on tighter channels cost crossings the site never pays. Every other property of the router is checked at the force layout's own least gap (`MIN_GAP`), where the same graph costs a fraction of the search. */
const SITE_GAP = channelGap(LEAST_CHANNEL_TRACKS);

/* The generated graphs are drawn with between `least` and `least + spread - 1` nodes and up to twice as many edges as nodes. */
const GENERATED = { least: 4, spread: 9 };

/* Each generated graph, routed once per seed and gap and shared by every test that reads it, so a test pays for one routing of its graph at most. */
const routedSeeds = new Map<string, { readonly edges: readonly RouteEdge[]; readonly nodes: readonly RouteNode[]; readonly result: ReturnType<typeof routeGraph> }>();

function routedSeed(seed: number, gap: number): { readonly edges: readonly RouteEdge[]; readonly nodes: readonly RouteNode[]; readonly result: ReturnType<typeof routeGraph> } {
  const key = `${String(seed)}:${String(gap)}`;
  const known = routedSeeds.get(key);
  if (known !== undefined) {
    return known;
  }
  const random = generator(seed);
  const nodeCount = GENERATED.least + Math.floor(random() * GENERATED.spread);
  const { edges, nodes } = randomGraph(seed, { edges: nodeCount + Math.floor(random() * nodeCount), nodes: nodeCount }, gap);
  const routed = { edges, nodes, result: routeGraph(nodes, edges) };
  routedSeeds.set(key, routed);

  return routed;
}

describe('routeGraph over generated graphs', ROUTING_TEST_TIMEOUT, () => {
  const seeds = Array.from({ length: 24 }, (_, index) => index + 1);

  it.each(seeds)('keeps every invariant and is deterministic for seed %i', (seed) => {
    const { edges, nodes, result: first } = routedSeed(seed, MIN_GAP);
    const again = routeGraph([...nodes].reverse(), [...edges].reverse());
    const byId = new Map(first.nodes.map((node) => [node.id, node] as const));

    expect(checkRoutes(first.nodes, first.edges)).toEqual([]);
    expect(checkSharedGrid(first.edges, GRID_PITCH, { origin: { x: first.bounds.left, y: first.bounds.top } })).toEqual([]);
    expect(new Map(again.edges.map((edge) => [edgeKey(edge), edge.points]))).toEqual(new Map(first.edges.map((edge) => [edgeKey(edge), edge.points])));
    expect(
      first.edges.filter((edge) => {
        const a = byId.get(edge.from);
        const b = byId.get(edge.to);

        return a === undefined || b === undefined || polylineLength(edge.points) < lowerBound(a, b) - TOLERANCE;
      }),
    ).toEqual([]);
  });
});

describe('detourBound', () => {
  it('is MAX_DETOUR_RATIO times the octilinear gap between the boxes plus DETOUR_ALLOWANCE pitches', () => {
    const pitches = { across: 10, down: 4 };
    const apart = { x: BOX_WIDTH + pitches.across * GRID_PITCH, y: BOX_HEIGHT + pitches.down * GRID_PITCH };
    const a = box('a', { x: 0, y: 0 });
    const b = box('b', apart);
    const gap = octileDistance({ x: 0, y: 0 }, { x: apart.x - BOX_WIDTH, y: apart.y - BOX_HEIGHT });

    expect(detourBound(a, b)).toBeCloseTo(MAX_DETOUR_RATIO * gap + DETOUR_ALLOWANCE * GRID_PITCH);
    expect(detourBound(b, a)).toBe(detourBound(a, b));
  });

  it('adds the way round the group between the boxes, and nothing for one inside it, one that leaves a side open or one that holds an end', () => {
    const down = 40;
    const a = box('a', { x: 0, y: 0 });
    const b = box('b', { x: 0, y: BOX_HEIGHT + down * GRID_PITCH });
    const tracks = 100;
    const wide = tracks * GRID_PITCH;
    const wall = { headerHeight: 0, headerWidth: 0, height: GRID_PITCH, id: 'wall', nodes: [], subgraphs: [], width: wide, x: 0, y: b.y / 2 };
    const plain = detourBound(a, b);
    // Out to the end of the wall, along its thickness and back in, each slanted leg being as long as octilinear steps make it.
    const side = { x: (wide - BOX_WIDTH) / 2, y: (b.y - BOX_HEIGHT - GRID_PITCH) / 2 };
    const round = 2 * octileDistance({ x: 0, y: 0 }, side) + GRID_PITCH;

    expect(detourBound(a, b, [wall])).toBeCloseTo(plain + round - (b.y - BOX_HEIGHT));
    expect(detourBound(b, a, [wall, { ...wall, width: wide / 2 }])).toBeCloseTo(detourBound(a, b, [wall]));
    expect(detourBound(a, b, [{ ...wall, x: wide }])).toBe(plain);
    expect(detourBound(a, b, [{ ...wall, y: b.y }])).toBe(plain);
  });

  it('adds the shortest way past every group in turn, in either direction', () => {
    const pitches = { apart: 100, down: 400, shift: 20, wide: 100 };
    const a = box('a', { x: 0, y: 0 });
    const b = box('b', { x: 0, y: BOX_HEIGHT + pitches.down * GRID_PITCH });
    const wide = pitches.wide * GRID_PITCH;
    const shift = pitches.shift * GRID_PITCH;
    const apart = pitches.apart * GRID_PITCH;
    const wall = { headerHeight: 0, headerWidth: 0, height: GRID_PITCH, id: 'wall', nodes: [], subgraphs: [], width: wide, x: 0, y: b.y / 2 };
    const upper = { ...wall, id: 'upper', x: shift, y: (b.y - apart) / 2 };
    const lower = { ...wall, id: 'lower', x: -shift, y: (b.y + apart) / 2 };
    // Out to the near end of the upper group, across to the near end of the lower one on the other side, and back in.
    const out = octileDistance({ x: 0, y: 0 }, { x: wide / 2 - shift - BOX_WIDTH / 2, y: upper.y - (GRID_PITCH + BOX_HEIGHT) / 2 });
    const between = octileDistance({ x: 0, y: 0 }, { x: wide - 2 * shift, y: apart - GRID_PITCH });
    const across = 2 * out + between + 2 * GRID_PITCH;
    // Staying on one side instead passes the near end of one group and the far end of the other.
    const far = octileDistance({ x: 0, y: 0 }, { x: wide / 2 + shift - BOX_WIDTH / 2, y: upper.y - (GRID_PITCH + BOX_HEIGHT) / 2 });
    const along = out + far + octileDistance({ x: 0, y: 0 }, { x: 2 * shift, y: apart - GRID_PITCH }) + 2 * GRID_PITCH;
    const expected = detourBound(a, b) + Math.min(across, along) - (b.y - BOX_HEIGHT);

    expect(detourBound(a, b, [upper, lower])).toBeCloseTo(expected);
    expect(detourBound(b, a, [lower, upper])).toBeCloseTo(expected);
    expect(detourBound(a, b, [upper, lower])).toBeGreaterThan(Math.max(detourBound(a, b, [upper]), detourBound(a, b, [lower])));
  });
});

describe('routeGraph on generated graphs, against straight lines and its detour bound', ROUTING_TEST_TIMEOUT, () => {
  const seeds = Array.from({ length: 48 }, (_, index) => index + 1);
  it.each(seeds)('turns every bend of every edge through exactly 45 degrees for seed %i', (seed) => {
    const { result } = routedSeed(seed, MIN_GAP);
    const bends = result.edges.flatMap((edge) => bendDegrees(edge.points));

    expect(bends.filter((degrees) => degrees !== OCTANT)).toEqual([]);
  });

  it.each(seeds)('crosses no more than straight lines between the layout centres, and keeps every edge within its bound, for seed %i', (seed) => {
    const { nodes, result } = routedSeed(seed, SITE_GAP);
    const centre = new Map(nodes.map((node) => [node.id, { x: node.x, y: node.y }]));
    const placed = new Map(result.nodes.map((node) => [node.id, node]));

    expect(result.stats.crossings).toBeLessThanOrEqual(countCrossings(result.edges.map((edge) => [centre.get(edge.from), centre.get(edge.to)].filter((point) => point !== undefined))));
    expect(
      result.edges.filter((edge) => {
        const a = placed.get(edge.from);
        const b = placed.get(edge.to);

        return a === undefined || b === undefined || polylineLength(edge.points) > detourBound(a, b) + TOLERANCE;
      }),
    ).toEqual([]);
  });

  it('uncrosses two edges of one node that a single reroute leaves crossed, by rerouting them as a pair', () => {
    const siblingSeed = 43;
    const { result } = routedSeed(siblingSeed, SITE_GAP);
    const siblings = result.edges.flatMap((one, index) => result.edges.slice(index + 1).filter((two) => [one.from, one.to].some((end) => end === two.from || end === two.to)).map((two) => countCrossings([one.points, two.points])));

    expect(siblings.reduce((sum, count) => sum + count, 0)).toBe(0);
  });
});

describe('routeGraph routing orders', ROUTING_TEST_TIMEOUT, () => {
  /* Trying every order multiplies the search by the factorial of its edge count, so only graphs at or below `EXHAUSTIVE_EDGE_LIMIT` pay it. */
  it('tries at most every order at the exhaustive limit and one order above it', () => {
    const small = randomGraph(EXHAUSTIVE_SEED, { edges: EXHAUSTIVE_EDGE_LIMIT, nodes: EXHAUSTIVE_EDGE_LIMIT });
    const large = randomGraph(EXHAUSTIVE_SEED, { edges: EXHAUSTIVE_EDGE_LIMIT + 1, nodes: EXHAUSTIVE_EDGE_LIMIT });

    expect(small.edges).toHaveLength(EXHAUSTIVE_EDGE_LIMIT);
    expect(large.edges).toHaveLength(EXHAUSTIVE_EDGE_LIMIT + 1);
    const { orders } = routeGraph(small.nodes, small.edges).stats;

    expect(orders).toBeGreaterThanOrEqual(1);
    expect(orders).toBeLessThanOrEqual(permutations(EXHAUSTIVE_EDGE_LIMIT).length);
    expect(routeGraph(large.nodes, large.edges).stats.orders).toBe(1);
  });
});

describe('routeGraph against every routing order', ROUTING_TEST_TIMEOUT, () => {
  /* At the limit the slotted pass tries every order; one edge above it, the heuristic order with rerouting must still draw what the best of every order draws, or the limit is set too low. These graphs have the fewest nodes, since the reference here routes every order of them. */
  const aboveLimit = { count: 3, first: 201, step: 3 };
  const seeds = { count: 6, first: 101 };
  const sizes = { least: 4, spread: 3 };
  const fixtures = [
    ...Array.from({ length: seeds.count }, (_, index) => randomGraph(seeds.first + index, { edges: EXHAUSTIVE_EDGE_LIMIT, nodes: sizes.least + (index % sizes.spread) })),
    ...Array.from({ length: aboveLimit.count }, (_, index) => randomGraph(aboveLimit.first + index * aboveLimit.step, { edges: EXHAUSTIVE_EDGE_LIMIT + 1, nodes: sizes.least })),
  ];

  it.each(fixtures.map((fixture, index) => [index, fixture] as const))('fixture %i is no worse than the best of all orders in crossings, then length', (_, { edges, nodes }) => {
    const result = routeGraph(nodes, edges);
    const explored = routeInEveryOrder(nodes, edges, permutations(edges.length));
    const best = explored.reduce((min, cost) => (cost.crossings < min.crossings || (cost.crossings === min.crossings && cost.length < min.length) ? cost : min));

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(result.stats.crossings).toBeLessThanOrEqual(best.crossings);
    expect(result.stats.crossings < best.crossings || result.stats.length <= best.length + TOLERANCE).toBe(true);
  });

  it('keeps equal GRID_PITCH perpendicular spacing across parallel verticals bending 45 degrees onto parallel diagonals', () => {
    const hubW = 8;
    const two = 2;
    const four = 4;
    const three = 3;
    const five = 5;
    const seven = 7;
    const ten = 10;
    const fourteen = 14;
    const sixteen = 16;
    const eighteen = 18;
    const nineteen = 19;
    const twentyTwo = 22;
    const rect = (id: string, spec: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }): RouteNode => ({
      height: spec.h * GRID_PITCH,
      id,
      width: spec.w * GRID_PITCH,
      x: spec.x * GRID_PITCH,
      y: spec.y * GRID_PITCH,
    });
    const nodes: readonly RouteNode[] = [
      rect('src', { h: two, w: hubW, x: 0, y: 0 }),
      rect('westCap', { h: two, w: two, x: -seven, y: 0 }),
      rect('eastCap', { h: two, w: two, x: seven, y: 0 }),
      rect('northCap', { h: two, w: hubW, x: 0, y: -four }),
      rect('wallL', { h: hubW, w: four, x: -four, y: seven }),
      rect('wallR', { h: four, w: four, x: four, y: five }),
      rect('wallD', { h: four, w: four, x: 0, y: sixteen }),
      rect('t0', { h: two, w: two, x: ten, y: twentyTwo }),
      rect('t1', { h: two, w: two, x: fourteen, y: nineteen }),
      rect('t2', { h: two, w: two, x: eighteen, y: sixteen }),
    ];
    const edges: readonly RouteEdge[] = [
      { from: 'src', to: 'westCap' },
      { from: 'src', to: 'eastCap' },
      { from: 'src', to: 'northCap' },
      { from: 'src', to: 't0' },
      { from: 'src', to: 't1' },
      { from: 'src', to: 't2' },
    ];
    const result = routeGraph(nodes, edges);

    expect(checkRoutes(result.nodes, result.edges)).toEqual([]);
    expect(checkSharedGrid(result.edges, GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })).toEqual([]);
    expect(result.stats.crossings).toBe(0);

    const targets = new Set(['t0', 't1', 't2']);
    const mainEdges = result.edges.filter((edge) => edge.from === 'src' && targets.has(edge.to));

    expect(mainEdges).toHaveLength(three);

    const vertXs: number[] = [];
    const diagOffsets: number[] = [];
    for (const edge of mainEdges) {
      const segs = edge.points.slice(1).map((p, i) => [edge.points[i] ?? p, p] as const);
      const firstVert = segs.find(([a, b]) => Math.abs(a.x - b.x) < TOLERANCE && Math.abs(a.y - b.y) > TOLERANCE);
      const diag = segs.find(([a, b]) => Math.abs(a.x - b.x) > TOLERANCE && Math.abs(Math.abs(a.x - b.x) - Math.abs(a.y - b.y)) < TOLERANCE);

      expect(firstVert).toBeDefined();
      expect(diag).toBeDefined();
      if (firstVert !== undefined && diag !== undefined) {
        vertXs.push(firstVert[0].x);
        diagOffsets.push((diag[0].x - diag[0].y) / Math.SQRT2);
      }
    }
    vertXs.sort((a, b) => a - b);
    diagOffsets.sort((a, b) => a - b);
    const vertDiffs = vertXs.slice(1).map((x, i) => x - (vertXs[i] ?? 0));
    const diagDiffs = diagOffsets.slice(1).map((d, i) => d - (diagOffsets[i] ?? 0));

    expect(vertDiffs[0]).toBeCloseTo(GRID_PITCH, five);
    expect(vertDiffs[1]).toBeCloseTo(GRID_PITCH, five);
    expect(diagDiffs[0]).toBeCloseTo(GRID_PITCH, five);
    expect(diagDiffs[1]).toBeCloseTo(GRID_PITCH, five);
  });
});

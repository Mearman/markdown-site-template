import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { routeProblemOf } from '../src/lib/graph-drawing';
import { BOX_HEIGHT, BOX_WIDTH } from '../src/lib/graph-force';
import * as refiner from '../src/lib/graph-layout-refine';
import type { PlacedRoute, RouteProblem } from '../src/lib/graph-layout-refine';
import * as router from '../src/lib/graph-route';
import * as grid from '../src/lib/graph-route-grid';
import * as checker from '../src/lib/graph-route-check';
import { directoryStore, layeredStore, memoryStore, routeKeyOf, routeMemoised, routeParameters } from '../src/lib/graph-route-memo';
import type { RouteStore } from '../src/lib/graph-route-memo';
import { makeScratch, search } from '../src/lib/graph-route-search';
import type { Search } from '../src/lib/graph-route-search';
import { checkpointSearch, stepCache } from '../src/lib/graph-route-steps';

const nodes = [
  { height: BOX_HEIGHT, id: 'a', width: BOX_WIDTH, x: 0, y: 0 },
  { height: BOX_HEIGHT, id: 'b', width: BOX_WIDTH, x: 0, y: 140 },
  { height: BOX_HEIGHT, id: 'c', width: BOX_WIDTH, x: 280, y: 70 },
] as const;

/* The least gap the fixture's boxes keep, and no more, so refinement may move them. */
const GAP = { least: 70 };

/* A one-candidate drawing problem over the fixture's nodes. */
const problem = (edges: RouteProblem['edges'], options: { readonly placed?: RouteProblem['candidates'][number]['nodes']; readonly gap?: number } = {}): RouteProblem => ({ candidates: [{ gap: options.gap ?? GAP.least, nodes: options.placed ?? nodes }], edges });

/* A store that counts what passes through it, so a test can see whether the router ran. */
function counted(inner: Readonly<RouteStore>): RouteStore & { readonly writes: () => number } {
  let writes = 0;

  return {
    read: (key) => inner.read(key),
    write: (key, result) => {
      writes += 1;
      inner.write(key, result);
    },
    writes: () => writes,
  };
}

const scratch = mkdtempSync(join(process.cwd(), 'node_modules', '.vite-route-memo-'));
afterAll(() => {
  rmSync(scratch, { force: true, recursive: true });
});

describe('routeKeyOf', () => {
  it('hashes every numeric export of the layout refinement, router, grid and checker, so no constant that shapes a placement or a route is left out', () => {
    const numeric = [...Object.entries(refiner), ...Object.entries(router), ...Object.entries(grid), ...Object.entries(checker)].filter(([, value]) => typeof value === 'number' || Array.isArray(value));

    expect(numeric.length).toBeGreaterThan(0);
    expect(numeric.filter(([name, value]) => routeParameters()[name] !== value)).toEqual([]);
    expect(routeParameters()).toHaveProperty('CROSSING_WEIGHT', router.CROSSING_WEIGHT);
    expect(routeParameters()).toHaveProperty('REFINE_ROUNDS', refiner.REFINE_ROUNDS);
  });

  it('ignores node order and changes with an edge, a position, a size, a gap or a subgraph', () => {
    const edges = [{ from: 'a', to: 'b' }];
    const key = routeKeyOf(problem(edges));
    const withSubgraph: RouteProblem = {
      candidates: [
        {
          gap: GAP.least,
          nodes,
          subgraphs: [{ headerHeight: 14, headerWidth: 70, height: 112, id: 'sg', nodes: ['a', 'b'], subgraphs: [], width: 280, x: 0, y: 70 }],
        },
      ],
      edges,
    };

    expect(routeKeyOf(problem(edges, { placed: [...nodes].reverse() }))).toBe(key);
    expect(routeKeyOf(problem([{ from: 'a', to: 'c' }]))).not.toBe(key);
    expect(routeKeyOf(problem(edges, { placed: nodes.map((node) => (node.id === 'c' ? { ...node, x: node.x + 1 } : node)) }))).not.toBe(key);
    expect(routeKeyOf(problem(edges, { placed: nodes.map((node) => (node.id === 'c' ? { ...node, width: node.width * 2 } : node)) }))).not.toBe(key);
    expect(routeKeyOf(problem(edges, { gap: GAP.least + 1 }))).not.toBe(key);
    expect(routeKeyOf(withSubgraph)).not.toBe(key);
    const merged = withSubgraph.candidates.map((candidate) => ({ ...candidate, subgraphs: candidate.subgraphs?.map((group) => ({ ...group, node: 'a' })) ?? [] }));
    expect(routeKeyOf({ candidates: merged, edges })).not.toBe(routeKeyOf(withSubgraph));
  });
});

describe('routeMemoised', () => {
  it('routes once for unchanged input and again for a changed edge', () => {
    const store = counted(memoryStore());
    const edges = [{ from: 'a', to: 'b' }];
    const first = routeMemoised(problem(edges), store);
    const second = routeMemoised(problem(edges), store);

    expect([first.reused, second.reused, store.writes()]).toEqual([false, true, 1]);
    expect(second.result).toEqual(first.result);
    expect(routeMemoised(problem([{ from: 'a', to: 'c' }]), store).reused).toBe(false);
    expect(store.writes()).toBe(2);
  });

  it('reuses a result another process stored on disk, through a fresh memory layer', () => {
    const edges = [{ from: 'b', to: 'c' }];
    const first = routeMemoised(problem(edges), layeredStore(memoryStore(), directoryStore(scratch)));
    const memory = counted(memoryStore());
    const second = routeMemoised(problem(edges), layeredStore(memory, directoryStore(scratch)));

    expect([first.reused, second.reused]).toEqual([false, true]);
    expect(second.result).toEqual(first.result);
    expect(memory.writes()).toBe(1);
    expect(readdirSync(scratch).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses a stored file that breaks the routing invariants instead of drawing it', () => {
    const edges = [{ from: 'a', to: 'c' }];
    const key = routeKeyOf(problem(edges));
    const none = { crossings: 0, length: 0 };
    const bad: PlacedRoute = { bounds: { bottom: 0, left: 0, right: 0, top: 0 }, edges: [{ from: 'a', points: [{ x: 0, y: 0 }, { x: 280, y: 70 }], to: 'c' }], layout: { after: none, before: none, candidates: 1, gap: GAP.least, moves: 0, rounds: 0 }, nodes, stats: { crossings: 0, expanded: 0, length: 0, orders: 1, rounds: 0 }, subgraphs: [] };
    writeFileSync(join(scratch, `${key}.json`), JSON.stringify({ key, result: bad }));

    expect(() => routeMemoised(problem(edges), directoryStore(scratch))).toThrow(/breaks the routing invariants/u);
  });

  it('refuses a stored file that breaks the subgraph invariants', () => {
    const edges = [{ from: 'a', to: 'c' }];
    const key = routeKeyOf(problem(edges));
    const valid = routeMemoised(problem(edges), memoryStore()).result;
    const badSubgraphs: PlacedRoute = {
      ...valid,
      subgraphs: [{ headerHeight: 14, headerWidth: 70, height: 112, id: 'sg', nodes: ['a'], subgraphs: [], width: 280, x: 0, y: 0 }],
    };
    writeFileSync(join(scratch, `${key}.json`), JSON.stringify({ key, result: badSubgraphs }));

    expect(() => routeMemoised(problem(edges), directoryStore(scratch))).toThrow(/breaks the subgraph invariants/u);
  });

  it('refuses a stored file filed under another key', () => {
    const edges = [{ from: 'c', to: 'a' }];
    const key = routeKeyOf(problem(edges));
    writeFileSync(join(scratch, `${key}.json`), JSON.stringify({ key: 'other', result: routeMemoised(problem(edges), memoryStore()).result }));

    expect(() => routeMemoised(problem(edges), directoryStore(scratch))).toThrow(/was stored under other/u);
  });
});

describe('incremental routing on disk', () => {
  const edges = [{ from: 'a', to: 'c' }, { from: 'b', to: 'c' }];

  it('preserves a connected group when an edit moves the surrounding graph', () => {
    const directory = join(scratch, 'force');
    const hits: boolean[] = [];
    const disk = directoryStore(directory, (step, hit) => {
      if (step === 'position') {
        hits.push(hit);
      }
    });
    const input: Graph = {
      edges: [{ from: 'a', kind: 'link', to: 'b' }, { from: 'c', kind: 'link', to: 'a' }],
      nodes: nodes.map(({ id }) => ({ id, kind: 'external', label: id, url: `https://example.org/${id}` })),
      subgraphs: [{ id: 'group', label: 'papers', nodes: ['a', 'b'], subgraphs: [], url: 'https://example.org/papers' }],
    };
    const first = routeProblemOf(input, layeredStore(memoryStore(), disk));
    expect(first).toEqual(routeProblemOf(input));
    expect(hits).toEqual(first.candidates.flatMap(() => [false, false]));

    const extra: Graph = {
      ...input,
      edges: [...input.edges, { from: 'c', kind: 'link', to: 'd' }],
      nodes: [...input.nodes, { id: 'd', kind: 'post', label: 'Another post', url: '/posts/another-post/' }],
    };
    hits.length = 0;
    expect(routeProblemOf(extra, disk)).toEqual(routeProblemOf(extra));
    expect(hits).toEqual(first.candidates.flatMap(() => [true, false]));

    hits.length = 0;
    const renamed: Graph = { ...input, nodes: input.nodes.map((node) => ({ ...node, label: 'x' })) };
    expect(routeProblemOf(renamed, disk)).toEqual(routeProblemOf(renamed));
    expect(hits).toEqual(first.candidates.flatMap(() => [true, true]));

    hits.length = 0;
    const repetitions = 30;
    const tooLong: Graph = { ...input, nodes: input.nodes.map((node) => ({ ...node, label: 'An unusually lengthy title '.repeat(repetitions) })) };
    expect(() => routeProblemOf(tooLong, disk)).toThrow('Graph title too long for a');
    expect(hits).toEqual([]);
  });

  it('resumes after an interruption with the same paths, masks and search counts as a fresh run', () => {
    const directory = join(scratch, 'resume');
    const input = problem(edges);
    const stop = directoryStore(directory, (stage) => {
      if (stage === 'search') {
        throw new Error('interrupted');
      }
    });

    expect(() => routeMemoised(input, stop)).toThrow('interrupted');
    expect(stop.read(routeKeyOf(input))).toBeUndefined();
    const events: string[] = [];
    const disk = directoryStore(directory, (stage, hit) => {
      events.push(`${stage} ${hit ? 'hit' : 'miss'}`);
    });
    const result = routeMemoised(input, layeredStore(memoryStore(), disk));

    expect(events.slice(0, 2)).toEqual(['layout hit', 'search hit']);
    expect(events).toContain('search miss');
    expect(result).toEqual({ result: refiner.placeAndRoute(input), reused: false });
    events.length = 0;
    const fresh = directoryStore(directory, (stage) => {
      events.push(stage);
    });
    expect(routeMemoised(input, fresh).reused).toBe(true);
    expect(events).toEqual([]);
  });

  it('reuses the unchanged placement and its routes when a different candidate is added', () => {
    const directory = join(scratch, 'placement');
    const first = problem(edges);
    routeMemoised(first, directoryStore(directory));
    const translated = nodes.map((node) => ({ ...node, x: node.x + grid.GRID_PITCH }));
    const other = problem(edges, { placed: translated });
    const both = { candidates: [...first.candidates, ...other.candidates], edges };
    const events: string[] = [];
    const disk = directoryStore(directory, (stage, hit) => {
      events.push(`${stage} ${hit ? 'hit' : 'miss'}`);
    });

    expect(routeMemoised(both, disk).result).toEqual(refiner.placeAndRoute(both));
    expect(events).toEqual(['layout hit', 'layout miss', 'routing hit']);
  });

  it('replays matching searches after a link edit and invalidates them when a box moves', () => {
    const directory = join(scratch, 'edits');
    const hits: boolean[] = [];
    const stages = directoryStore(directory, (stage, hit) => {
      if (stage === 'search') {
        hits.push(hit);
      }
    }).stages;
    stages?.route(nodes, edges.slice(0, 1));
    hits.length = 0;
    expect(stages?.route(nodes, edges)).toEqual(router.routeGraph(nodes, edges));
    expect(hits).toContain(true);
    expect(hits).toContain(false);

    const moved = nodes.map((node) => ({ ...node, y: node.y + grid.GRID_PITCH }));
    hits.length = 0;
    expect(stages?.route(moved, edges)).toEqual(router.routeGraph(moved, edges));
    expect(hits[0]).toBe(false);
  });

  it('recomputes a partial file or a checkpoint copied under the wrong key', () => {
    const directory = join(scratch, 'damaged');
    const input = problem(edges);
    const stop = directoryStore(directory, (stage) => {
      if (stage === 'routing') {
        throw new Error('interrupted');
      }
    });
    expect(() => routeMemoised(input, stop)).toThrow('interrupted');
    const folder = join(directory, 'steps', 'search');
    const [first, second] = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((entry) => entry.endsWith('.json'));
    if (first === undefined || second === undefined) {
      throw new Error('missing checkpoints');
    }
    writeFileSync(join(folder, first), readFileSync(join(folder, second)));
    writeFileSync(join(folder, second), '{"result":');
    rmSync(join(directory, 'steps', 'routing'), { recursive: true });
    const missed: string[] = [];
    const disk = directoryStore(directory, (stage, hit) => {
      if (!hit) {
        missed.push(stage);
      }
    });

    expect(routeMemoised(input, disk).result).toEqual(refiner.placeAndRoute(input));
    expect(missed.filter((step) => step === 'search').length).toBeGreaterThanOrEqual(2);
    expect(readdirSync(directory, { encoding: 'utf8', recursive: true }).some((entry) => entry.endsWith('.tmp'))).toBe(false);
  });

  it('distinguishes occupied tracks and score bounds, including a failed search and its footprint', () => {
    const directory = join(scratch, 'footprint');
    const remoteOffset = 1400;
    const far = nodes.map((node) => ({ ...node, id: `far-${node.id}`, x: node.x + remoteOffset }));
    const board = grid.buildGrid([...nodes, ...far], edges);
    const scratchpad = makeScratch(board);
    const occupancy = new grid.Occupancy(board);
    const input: Search = {
      counter: { expanded: 0 }, force: false, from: 0, grid: board, history: new Int32Array(board.vertexCount),
      limit: router.detourBound(nodes[0], nodes[2]) / grid.GRID_PITCH, occupancy, scratch: scratchpad, to: 2,
      weights: { conflict: router.CONFLICT_WEIGHT, crossing: router.CROSSING_WEIGHT, history: router.HISTORY_WEIGHT },
    };
    const hits: boolean[] = [];
    const find = checkpointSearch('fixture', stepCache(directory, (_, hit) => {
      hits.push(hit);
    }));
    const initial = find(input);
    if (!initial) {
      throw new Error('expected a path');
    }
    const remote = search({ ...input, from: 3, to: 5 });
    if (!remote) {
      throw new Error('expected a distant path');
    }
    occupancy.occupy(remote.vertices, 1, 1);
    expect(find(input)).toEqual(initial);
    occupancy.occupy(initial.vertices, 0, 1);
    expect(find(input)).toEqual(search(input));
    occupancy.occupy(initial.vertices, 0, -1);
    expect(find(input)).toEqual(initial);
    const blocked = { ...input, maxScore: 0 };
    expect(find(blocked)).toBeUndefined();
    const touched = [...scratchpad.mask.words];
    expect(touched.some((word) => word !== 0)).toBe(true);
    scratchpad.mask.clear();
    expect(find(blocked)).toBeUndefined();
    expect([...scratchpad.mask.words]).toEqual(touched);
    expect(hits).toEqual([false, true, false, true, false, true]);
  });
});

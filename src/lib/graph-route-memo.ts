import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { Point } from './routing';
import { positionBoxes } from './graph-compound';
import { BOX_ASPECT } from './graph-force';
import * as refiner from './graph-layout-refine';
import { placeAndRoute } from './graph-layout-refine';
import type { PlacedRoute, Refined, RouteProblem, RouteStages } from './graph-layout-refine';
import * as router from './graph-route';
import type { RouteResult } from './graph-route';
import * as grid from './graph-route-grid';
import { snap, snapSubgraph } from './graph-route-snap';
import { checkpointSearch, digest, stepCache, writeAtomically } from './graph-route-steps';
import type { StepListener } from './graph-route-steps';
import * as checker from './graph-route-check';
import { checkRoutes, checkSharedGrid, checkSubgraphs, edgeKey } from './graph-route-check';

/* Layout refinement and routing memoised by content: the key is a hash of everything their output depends on, so a stored result is reused exactly when routing again would give the same answer, and a stale one can never match. */

/** Where routed graphs are stored, relative to the repository root: under `node_modules/.cache`, which is never committed and which the content loader never reads. */
export const ROUTE_CACHE_DIRECTORY = join('node_modules', '.cache', 'graph-route');

interface DiskStages extends RouteStages {
  readonly position: typeof positionBoxes;
  readonly ray: (prefix: string, solve: () => readonly Point[] | undefined) => readonly Point[] | undefined;
}

/** A place to keep routed graphs by key. */
export interface RouteStore {
  readonly stages?: DiskStages | undefined;
  read: (key: string) => PlacedRoute | undefined;
  write: (key: string, result: PlacedRoute) => void;
}

const point = z.object({ x: z.number(), y: z.number() });
const rayPath = z.array(point).nullable();
const positions = z.array(z.tuple([z.string(), point]));
/* Bump for changes to the force or box separation algorithms. The resulting
   coordinates themselves are part of every downstream key. */
const POSITION_VERSION = 1;
const straightCost = z.object({ crossings: z.number(), length: z.number() });
const subgraphSchema = z.object({
  headerHeight: z.number(),
  headerWidth: z.number(),
  height: z.number(),
  id: z.string(),
  node: z.string().exactOptional(),
  nodes: z.array(z.string()),
  parent: z.string().exactOptional(),
  subgraphs: z.array(z.string()),
  width: z.number(),
  x: z.number(),
  y: z.number(),
});
const nodeSchema = z.object({ height: z.number(), id: z.string(), width: z.number(), x: z.number(), y: z.number() });
const refinedSchema: z.ZodType<Refined> = z.object({
  after: straightCost,
  before: straightCost,
  moves: z.number(),
  nodes: z.array(nodeSchema),
  rounds: z.number(),
  subgraphs: z.array(subgraphSchema),
  tests: z.number(),
  touched: z.number(),
});
const routedSchema = z.object({
  bounds: z.object({ bottom: z.number(), left: z.number(), right: z.number(), top: z.number() }),
  edges: z.array(z.object({ from: z.string(), points: z.array(point), to: z.string() })),
  nodes: z.array(nodeSchema),
  stats: z.object({ crossings: z.number(), expanded: z.number(), length: z.number(), orders: z.number(), rounds: z.number() }),
  subgraphs: z.array(subgraphSchema),
});
const resultSchema = routedSchema.extend({
  layout: z.object({ after: straightCost, before: straightCost, candidates: z.number(), gap: z.number(), moves: z.number(), rounds: z.number() }),
});
const storedSchema = z.object({ key: z.string(), result: resultSchema });

/* A number, or a list of numbers, as a module exports its constants. */
function isParameter(value: unknown): value is number | readonly number[] {
  return typeof value === 'number' || (Array.isArray(value) && value.every((item) => typeof item === 'number'));
}

/**
 * Every numeric export, single or list, of the layout refinement, the router, its grid and its checker, by name: the router version and every constant that can shape a placement or a route. Read from the modules themselves, so a new constant joins the memo key without anyone listing it.
 * @returns The parameters, sorted by name.
 */
export function routeParameters(): Readonly<Record<string, number | readonly number[]>> {
  return Object.fromEntries(
    [...Object.entries(refiner), ...Object.entries(router), ...Object.entries(grid), ...Object.entries(checker)]
      .flatMap(([name, value]) => (isParameter(value) ? [[name, value] as const] : []))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/**
 * The memo key of a drawing problem: a SHA-256 over `routeParameters`, the edges, and every candidate placement's gap, nodes and subgraphs in a canonical order.
 * @param problem - The edges and candidate placements as they will be given to `placeAndRoute`.
 * @returns A hex digest.
 */
export function routeKeyOf(problem: RouteProblem): string {
  const canonical = {
    candidates: problem.candidates.map((candidate) => ({
      gap: candidate.gap,
      nodes: [...candidate.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((node) => [node.id, node.x, node.y, node.width, node.height]),
      subgraphs: [...(candidate.subgraphs ?? [])]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((sg) => [sg.id, sg.parent ?? '', sg.x, sg.y, sg.width, sg.height, sg.headerWidth, sg.headerHeight, sg.nodes, sg.subgraphs, sg.node]),
    })),
    constants: routeParameters(),
    edges: problem.edges.map((edge) => edgeKey(edge)),
  };

  return digest(canonical);
}

/**
 * Places and routes a graph through a store: a stored result under the same key is returned as it is, otherwise `placeAndRoute` runs and its result is stored.
 * @param problem - The edges and candidate placements.
 * @param store - Where results are kept.
 * @returns The routed drawing and whether it came from the store.
 */
export function routeMemoised(problem: RouteProblem, store: Readonly<RouteStore>): { readonly result: PlacedRoute; readonly reused: boolean } {
  const key = routeKeyOf(problem);
  const stored = store.read(key);
  if (stored !== undefined) {
    return { result: stored, reused: true };
  }
  const result = placeAndRoute(problem, store.stages);
  store.write(key, result);

  return { result, reused: false };
}

/**
 * A store held in memory for the life of the process.
 * @returns The store.
 */
export function memoryStore(): RouteStore {
  const results = new Map<string, PlacedRoute>();

  return {
    read: (key) => results.get(key),
    write: (key, result) => {
      results.set(key, result);
    },
  };
}

function validateDrawing(result: RouteResult, file: string): void {
  const subgraphViolations = checkSubgraphs(result.nodes, result.subgraphs);
  if (subgraphViolations.length > 0) {
    throw new Error(`the routed graph in ${file} breaks the subgraph invariants: ${subgraphViolations.map((violation) => `${violation.subgraph} ${violation.detail}`).join('; ')}`);
  }
  const violations = [...checkRoutes(result.nodes, result.edges, result.subgraphs), ...checkSharedGrid(result.edges, grid.GRID_PITCH, { origin: { x: result.bounds.left, y: result.bounds.top } })];
  if (violations.length > 0) {
    throw new Error(`the routed graph in ${file} breaks the routing invariants: ${violations.map((violation) => `${violation.edge} ${violation.detail}`).join('; ')}`);
  }
}

/* A changed candidate need not affect the winning placement. And when the
   edges change but the snapped geometry stays put, earlier searches can
   still hit even though the complete drawing has a different key. */
function diskStages(directory: string, listener?: StepListener): DiskStages {
  const memo = stepCache(directory, listener);
  const version = digest(routeParameters());

  return {
    position: (items, edges, gap, kind) => {
      const inputs = [POSITION_VERSION, grid.GRID_PITCH, BOX_ASPECT, kind, gap, items, edges.map(({ from, to }) => [from, to])];

      return new Map(memo('position', inputs, positions, () => [...positionBoxes(items, edges, gap, kind)]));
    },
    ray: (prefix, solve) => memo<readonly Point[] | null>('ray', prefix, rayPath, () => solve() ?? null) ?? undefined,
    refine: (nodes, edges, gap, subgraphs) =>
      memo('layout', [version, nodes, edges, gap, subgraphs ?? []], refinedSchema, () => refiner.refineLayout(nodes, edges, gap, subgraphs)),
    route: (nodes, edges, groups) => {
      const subgraphs = groups ?? [];
      /* Keep index order but normalise object field order after a disk read. */
      const geometry = digest([version, nodes.map((node) => nodeSchema.parse(snap(node))), subgraphs.map((group) => subgraphSchema.parse(snapSubgraph(group)))]);
      const result = memo<RouteResult>('routing', [geometry, edges], routedSchema, () => router.routeWithSearch(nodes, edges, subgraphs, checkpointSearch(geometry, memo)));
      validateDrawing(result, directory);

      return result;
    },
  };
}

/**
 * A store of one JSON file per key in a directory. A file is trusted only when it parses, names its own key and passes `checkRoutes` and `checkSubgraphs`; one that does not is an error, never silently replaced. Writes go through a temporary file and a rename, so a reader never sees half a file.
 * @param directory - Absolute path of the directory.
 * @param listener - Progress on each completed or reused step.
 * @returns The store.
 * @throws Error - from `read`, when a stored file is not a valid routed graph for its key.
 */
export function directoryStore(directory: string, listener?: StepListener): RouteStore {
  const fileOf = (key: string): string => join(directory, `${key}.json`);

  return {
    read: (key) => {
      let text: string;
      try {
        text = readFileSync(fileOf(key), 'utf8');
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          return undefined;
        }
        throw error;
      }
      const stored = storedSchema.parse(JSON.parse(text));
      if (stored.key !== key) {
        throw new Error(`the routed graph in ${fileOf(key)} was stored under ${stored.key}`);
      }
      validateDrawing(stored.result, fileOf(key));

      return stored.result;
    },
    stages: diskStages(directory, listener),
    write: (key, result) => {
      mkdirSync(directory, { recursive: true });
      writeAtomically(fileOf(key), JSON.stringify({ key, result }));
    },
  };
}

/**
 * A store that answers from the first store that holds a key and writes to every store, so a process keeps its own results in memory and shares them on disk.
 * @param stores - The stores, fastest first.
 * @returns The layered store.
 */
export function layeredStore(...stores: readonly Readonly<RouteStore>[]): RouteStore {
  return {
    read: (key) => {
      for (const [index, store] of stores.entries()) {
        const found = store.read(key);
        if (found !== undefined) {
          stores.slice(0, index).forEach((faster) => {
            faster.write(key, found);
          });

          return found;
        }
      }

      return undefined;
    },
    stages: stores.find((store) => store.stages !== undefined)?.stages,
    write: (key, result) => {
      stores.forEach((store) => {
        store.write(key, result);
      });
    },
  };
}

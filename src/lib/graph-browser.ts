import type { Graph } from './graph';
import { readLayouts, saveLayout } from './graph-browser-cache';
import type { GraphStore } from './graph-browser-cache';
import { browserProblem, placeBrowserGraph } from './graph-browser-layout';
import type { BrowserProblem } from './graph-browser-layout';
import { reuseGeometry, validGeometry, widenedBounds } from './graph-browser-reuse';
import { routeMissing } from './graph-browser-route';
import type { GraphGeometry } from './graph-drawing-view';

const BATCH_SIZE = 32;

interface LayoutOptions {
  readonly batchSize?: number;
  readonly seed?: GraphGeometry;
  readonly signal?: AbortSignal;
  readonly store?: GraphStore | undefined;
}

interface Layout {
  readonly source: 'fresh' | 'server' | 'storage';
  readonly reused: number;
  readonly geometry: GraphGeometry;
}

interface Start extends Layout {
  readonly changed: boolean;
}

async function startingPoint(problem: BrowserProblem, options: LayoutOptions): Promise<Start | undefined> {
  const seed = options.seed && reuseGeometry(problem, options.seed);
  let best: Start | undefined = seed && { changed: true, geometry: seed, reused: seed.edges.length, source: 'server' };
  if (best?.reused === problem.edges.length) {
    return best;
  }
  for await (const saved of readLayouts(options.store)) {
    if (best && saved.edges.length <= best.reused) {
      continue;
    }
    const geometry = reuseGeometry(problem, saved);
    if (geometry && (!best || geometry.edges.length > best.reused)) {
      const changed = saved.nodes.length !== geometry.nodes.length || saved.edges.length !== geometry.edges.length
        || geometry.nodes.some((node, index) => node !== saved.nodes[index])
        || geometry.edges.some((edge, index) => edge !== saved.edges[index]);
      best = { changed, geometry, reused: geometry.edges.length, source: 'storage' };
      if (best.reused === problem.edges.length) {
        break;
      }
    }
  }

  return best;
}

async function finish(problem: BrowserProblem, options: LayoutOptions, start: Start): Promise<Layout> {
  const { signal } = options;
  const batchSize = options.batchSize !== undefined && Number.isSafeInteger(options.batchSize) && options.batchSize > 0 ? options.batchSize : BATCH_SIZE;
  const edges = [...start.geometry.edges];
  const bounds = { ...start.geometry.bounds };
  const geometry = { ...start.geometry, bounds, edges };
  const checkpoint = async (store: GraphStore | undefined, complete: boolean): Promise<GraphStore | undefined> => {
    signal?.throwIfAborted();
    const written = store && await saveLayout(store, complete ? 'complete' : 'partial', geometry);
    signal?.throwIfAborted();

    return written === true ? store : undefined;
  };
  /* The first step routes every missing link, since a later one can still
     move an earlier one, and no abort can interrupt it. Terminating the
     worker before then loses all of that routing. The later steps only hand
     over finished routes, each batch once the one before has committed. */
  const routes = routeMissing(start.geometry, problem.edges);
  const advance = async (store: GraphStore | undefined): Promise<GraphStore | undefined> => {
    const end = store ? Math.min(problem.edges.length, edges.length + batchSize) : problem.edges.length;
    while (edges.length < end) {
      signal?.throwIfAborted();
      const step = routes.next();
      if (step.done === true) {
        throw new Error('browser router left an edge out');
      }
      const grown = widenedBounds(bounds, step.value.points);
      bounds.right = grown.right;
      bounds.bottom = grown.bottom;
      edges.push(step.value);
    }
    if (edges.length < problem.edges.length) {
      return advance(await checkpoint(store, false));
    }

    return store;
  };
  const first = start.source === 'fresh' && edges.length < problem.edges.length ? await checkpoint(options.store, false) : options.store;
  const store = await advance(first);
  if (edges.length !== problem.edges.length || ((start.source === 'fresh' || edges.length > start.reused) && !validGeometry(geometry))) {
    throw new Error('browser layout failed graph validation');
  }
  if (start.changed || edges.length !== start.reused) {
    await checkpoint(store, true);
  }

  return { geometry, reused: start.reused, source: start.source };
}

/**
 * Lay out the public graph off the main thread. Prefer the server drawing,
 * then reusable stored paths. If a previous placement cannot accommodate a
 * new link, make a fresh placement before giving up.
 * @param graph - Only the listed graph supplied by the public endpoint.
 * @param options - A server seed, optional backing store and cancellation.
 * @returns The verified geometry and how much routing it reused.
 */
export async function layoutInBrowser(graph: Graph, options: LayoutOptions = {}): Promise<Layout> {
  options.signal?.throwIfAborted();
  const problem = browserProblem(graph);
  const start = await startingPoint(problem, options);
  options.signal?.throwIfAborted();
  if (start) {
    try {
      return await finish(problem, options, start);
    } catch {
      options.signal?.throwIfAborted();
    }
  }

  return finish(problem, options, { changed: true, geometry: placeBrowserGraph(problem), reused: 0, source: 'fresh' });
}

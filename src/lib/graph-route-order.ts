import type { RouteNode, RouteSubgraph } from './graph-route-check';
import type { Occupancy } from './graph-route-grid';
import type { Cost, Path } from './graph-route-search';

/* Once the routes exist we can judge a change of order by the polylines it
   actually produces. Two equally sized direct children occupy interchangeable
   slots: all the grid's obstacles, ports and enclosing groups stay valid.
   Only paths incident to the two children need another search. */

interface Ends {
  readonly from: number;
  readonly to: number;
}

interface Trial extends Ends {
  readonly index: number;
  readonly original: Path;
}

interface Routing {
  readonly distance: (from: number, to: number) => number;
  readonly jobs: readonly Ends[];
  readonly occupancy: Occupancy;
  readonly paths: readonly Path[];
  readonly search: (from: number, to: number, budget: Pick<Cost, 'crossings' | 'length' | 'turning'>) => Path | undefined;
}

const EPSILON = 1e-6;

function trialRoutes(trials: readonly Trial[], { occupancy, search, distance }: Routing): ReadonlyMap<number, Path> | undefined {
  let length = 0;
  let turns = 0;
  let crossings = 0;
  let minimum = 0;
  for (const { index, original, from, to } of trials) {
    length += original.length;
    turns += original.turning;
    minimum += distance(from, to);
    /* Count crossings between affected paths only once, as each leaves. */
    occupancy.occupy(original.vertices, index, -1);
    crossings += occupancy.crossingsOf(original.vertices);
  }

  const fresh = new Map<number, Path>();
  if (minimum <= length + EPSILON) {
    for (const { index, from, to } of trials) {
      minimum -= distance(from, to);
      const path = search(from, to, { crossings, length: length - minimum, turning: turns });
      if (path === undefined || path.conflicts > 0 || path.length > length - minimum + EPSILON || path.turning > turns || path.crossings > crossings || new Set(path.vertices).size !== path.vertices.length) {
        break;
      }
      length -= path.length;
      turns -= path.turning;
      crossings -= path.crossings;
      fresh.set(index, path);
      occupancy.occupy(path.vertices, index, 1);
    }
  }
  if (fresh.size === trials.length && (crossings > 0 || length > EPSILON || turns > 0)) {
    return fresh;
  }
  for (const [index, path] of fresh) {
    occupancy.occupy(path.vertices, index, -1);
  }
  for (const { index, original } of trials) {
    occupancy.occupy(original.vertices, index, 1);
  }

  return undefined;
}

function* siblingPairs(subgraphs: readonly RouteSubgraph[]): Generator<readonly [string, string]> {
  const groups = subgraphs.filter((group) => group.nodes.length > 1).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const group of groups) {
    const ids = [...group.nodes].sort();
    for (const [index, a] of ids.entries()) {
      for (const b of ids.slice(index + 1)) {
        yield [a, b];
      }
    }
  }
}

/**
 * Try sibling exchanges in stable ID order, retaining a change only if it
 * saves crossings, bends or length without increasing either other measure.
 * @param nodes - Snapped nodes, in grid index order.
 * @param subgraphs - Direct child lists, excluding nodes merged into headers.
 * @param routing - Current tracks, jobs and paths with the grid's free-path search and distance bound.
 * @returns New positions and paths in the original node and edge order.
 */
export function orderSiblings(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[], routing: Routing): { readonly nodes: readonly RouteNode[]; readonly paths: readonly Path[] } {
  const { jobs, paths } = routing;
  if (!subgraphs.some((group) => group.nodes.length > 1)) {
    return { nodes, paths };
  }
  const indices = new Map(nodes.map((node, index) => [node.id, index]));
  const slots = nodes.map((_, index) => index);
  const ordered = [...paths];
  const neighbours = nodes.map(() => new Set<number>());
  for (const { from, to } of jobs) {
    neighbours[from]?.add(to);
    neighbours[to]?.add(from);
  }

  for (const [a, b] of siblingPairs(subgraphs)) {
    const one = indices.get(a);
    const two = indices.get(b);
    if (one === undefined || two === undefined) {
      continue;
    }
    const left = nodes[one];
    const right = nodes[two];
    if (!left || left.width !== right?.width || left.height !== right.height) {
      continue;
    }
    const first = neighbours[one];
    const second = neighbours[two];
    /* Exchanging two leaves of the same article only exchanges their labels. */
    if (first && first.size === second?.size && [...first].every((n) => n === two || second.has(n))) {
      continue;
    }

    const slot = (i: number): number => slots[i === one ? two : i === two ? one : i] ?? i;
    const trials = jobs.flatMap(({ from, to }, index) => {
      const original = ordered[index];

      return original !== undefined && (from === one || to === one || from === two || to === two)
        ? [{ from: slot(from), index, original, to: slot(to) }] : [];
    });
    const fresh = trialRoutes(trials, routing);
    if (fresh) {
      [slots[one], slots[two]] = [slot(one), slot(two)];
      for (const [index, path] of fresh) {
        ordered[index] = path;
      }
    }
  }

  return {
    nodes: nodes.map((node, i) => {
      const placed = nodes[slots[i] ?? i] ?? node;

      return { ...node, x: placed.x, y: placed.y };
    }),
    paths: ordered,
  };
}

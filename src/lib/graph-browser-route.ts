import type { GraphGeometry } from './graph-drawing-view';
import { Tracks, TURN_CLEARANCE, across, along, heading, inPitches } from './graph-browser-tracks';
import type { Conflict, Heading, Ray } from './graph-browser-tracks';
import { CONFLICT_WEIGHT, HISTORY_WEIGHT, MAX_DISPLACEMENTS_PER_EDGE, detourBound } from './graph-route';
import { TRACK_CLEARANCE, boxOf, edgeKey, segmentDistance, segmentsOf, simplify } from './graph-route-check';
import type { RouteEdge, RouteNode, RoutedEdge } from './graph-route-check';
import { DIRECTIONS, GRID_PITCH, LINES, OUT, portDemand } from './graph-route-grid';
import { StateQueue } from './graph-route-queue';
import { TOUCH } from './routing';
import type { Point, Rect } from './routing';

/** The browser looks for a quick valid join. The build has time to compare more alternatives. */
export interface RayOptions {
  readonly alternatives: number;
  readonly bend: number;
  readonly budget: number;
  readonly crossing: number;
  readonly distance: number;
  /** The most rays to follow for each link, on average, before giving up. Leave it out where `memo` replays searches, since the count would then depend on what was saved. */
  readonly patience?: number;
  readonly memo?: (edge: RouteEdge, reverse: boolean, solve: () => readonly Point[] | undefined) => readonly Point[] | undefined;
}

/* With the searches one link may always run, this patience comes to several times what a hub with a link on nearly every port takes. */
const INTERACTIVE: RayOptions = { alternatives: 32, bend: 6, budget: 400, crossing: 10, distance: 1.55, patience: 1000 };

export class NoFreeTracks extends Error {}

const SAMPLE_STRIDE = 6;
const NEAR = 4;
const HEADING_WEIGHT = 0.16;
const CELL = 10;
const RETRY_CELL = 6;
const RETRY_WEIGHT = 3;
const RETRY_STEPS = 2400;
const FALLBACK_STEPS = 6000;
const FINE_CELL = 3;
const FINE_STEPS = 30000;
/* What every search for one link after its first can follow, where all of them fail. */
const RETRIES = RETRY_STEPS + FALLBACK_STEPS + FALLBACK_STEPS + FALLBACK_STEPS + FINE_STEPS;
const PRECISION = 1e8;
const OCTILE_EXTRA = Math.SQRT2 - 1;

interface Leg extends Ray {
  readonly previous: Leg | undefined;
  readonly next: Leg | undefined;
  readonly estimate: number;
  readonly key: number;
  readonly length: number;
  readonly cost: number;
}

interface Port extends Point {
  readonly direction: Heading;
}

function portsOf({ top, bottom, left, right }: Rect): Port[] {
  const ports: Port[] = [];
  for (let y = top + 1; y < bottom; y += 1) {
    ports.push({ direction: heading(OUT.west), x: left, y }, { direction: heading(OUT.east), x: right, y });
  }
  for (let x = left + 1; x < right; x += 1) {
    ports.push({ direction: heading(OUT.north), x, y: top }, { direction: heading(OUT.south), x, y: bottom });
  }

  return ports;
}

interface Search {
  readonly options: RayOptions;
  readonly limit: number;
  readonly tracks: Tracks;
  readonly cell: number;
  readonly stride: number;
  readonly weight: number;
  readonly budget: number;
}

/* Keep the cheapest approach to a small area for each heading. The actual
   rays, including all ports, stay on the exact grid even on the coarse pass. */
class Front {
  readonly queue = new StateQueue();

  readonly lines = new Map<number, Leg>();

  private readonly states: Leg[] = [];

  private readonly best = new Map<number, number>();

  private readonly target: Rect;

  readonly search: Search;

  readonly centre: Point;

  constructor(search: Search, ports: readonly Port[], target: Rect) {
    this.search = search;
    this.target = target;
    this.centre = { x: (target.left + target.right) / 2, y: (target.top + target.bottom) / 2 };
    for (const port of ports) {
      this.offer(port, undefined, 0, 0);
    }
  }

  offer({ x, y, direction }: Port, previous: Leg | undefined, length: number, cost: number): void {
    const { target, centre, search } = this;
    const dx = Math.max(0, x - target.right, target.left - x);
    const dy = Math.max(0, y - target.bottom, target.top - y);
    const distance = Math.max(dx, dy) + Math.min(dx, dy) * OCTILE_EXTRA;
    if (length + distance > search.limit + TOUCH) {
      return;
    }
    const ahead = along(direction, centre.x - x, centre.y - y);
    const side = Math.abs(across(direction, centre.x - x, centre.y - y));
    const inLine = direction.y === 0 ? dy === 0 : dx === 0;
    const turns = direction.index % 2 ? (ahead + search.options.bend >= side ? 1 : LINES - 1) : ahead > 0 ? (inLine ? 0 : 2) : LINES;
    const offset = Math.round(across(direction, x, y));
    const start = along(direction, x, y);
    const key = (Math.floor(offset / search.cell) * DIRECTIONS + direction.index) * search.stride + Math.floor(start / search.cell);
    const estimate = cost + search.weight * distance + turns * search.options.bend + Math.max(0, side - ahead) * HEADING_WEIGHT;
    if (previous) {
      if ((this.best.get(key) ?? Infinity) <= estimate + TOUCH) {
        return;
      }
      this.best.set(key, estimate);
    }
    const line = offset * DIRECTIONS + direction.index;
    const leg = { cost, direction, estimate, key, length, next: this.lines.get(line), offset, previous, start, x, y };
    this.queue.push(estimate, 0, this.states.length);
    this.states.push(leg);
    this.lines.set(line, leg);
  }

  take(): Leg | undefined {
    while (this.queue.size) {
      const leg = this.states[this.queue.pop()];
      if (leg && (!leg.previous || leg.estimate <= (this.best.get(leg.key) ?? Infinity) + TOUCH)) {
        return leg;
      }
    }

    return undefined;
  }
}

function path(end: Leg): Point[] {
  const pixels = (value: number): number => Math.round(value * GRID_PITCH * PRECISION) / PRECISION;
  const points: Point[] = [];
  for (let leg: Leg | undefined = end; leg; leg = leg.previous) {
    points.push({ x: pixels(leg.x), y: pixels(leg.y) });
  }

  return points;
}

/**
 * Whether a routed polyline keeps every pair of non-adjacent runs at least the track clearance apart.
 * Rejecting self-crossing or near-touching loops stops a bidirectional join from folding over itself and placing two crossings of another edge closer than two hop radii.
 * @param points - Polyline vertices in drawing units.
 * @returns True when every pair of non-adjacent simplified segments stays at least `TRACK_CLEARANCE` apart.
 */
export function selfClean(points: readonly Point[]): boolean {
  const runs = segmentsOf(simplify(points));
  for (let i = 0; i < runs.length; i += 1) {
    const one = runs[i];
    if (!one) {
      continue;
    }
    for (let j = i + 2; j < runs.length; j += 1) {
      const two = runs[j];
      if (two && segmentDistance(one[0], one[1], two[0], two[1]) < TRACK_CLEARANCE - TOUCH) {
        return false;
      }
    }
  }

  return true;
}

/* The price of the displaceable routes a ray meets if it turns at `end`. */
function tollTo(conflicts: readonly Conflict[], end: number, crossingCost: number): number {
  let total = 0;
  for (const { at, cost, crossing } of conflicts) {
    if (crossing && Math.abs(at - end) >= TURN_CLEARANCE) {
      total += at < end ? crossingCost : 0;
    } else if (crossing || at < end) {
      total += cost;
    }
  }

  return total;
}

/* A turn of one octant reaches an adjacent family every sqrt(2) pitches.
   Try every turn near the ends of the ray and where it lines up with the
   target. Sample longer empty stretches at wider intervals. */
function branch(front: Front, ray: Leg, reach: number): void {
  const { options, tracks: { conflicts, crossings } } = front.search;
  const { x, y, direction } = ray;
  const dx = front.centre.x - x;
  const dy = front.centre.y - y;
  const ahead = along(direction, dx, dy);
  const toward = ahead - Math.abs(across(direction, dx, dy));
  for (const turn of [-1, 1]) {
    const next = heading(direction.index + turn);
    const offset = across(next, x, y) * turn;
    const first = (offset - Math.floor(offset - Math.SQRT1_2 + TOUCH)) * Math.SQRT2;
    let step = 0;
    let crossed = 0;
    for (let t = first; t < reach; t += Math.SQRT2) {
      const sample = step % SAMPLE_STRIDE === 0;
      step += 1;
      if (!sample && t > NEAR && reach - t > NEAR && Math.abs(toward - t) > NEAR && Math.abs(ahead - t) > NEAR) {
        continue;
      }
      while ((crossings[crossed] ?? Infinity) < t) {
        crossed += 1;
      }
      if (t - (crossings[crossed - 1] ?? -Infinity) < TURN_CLEARANCE || (crossings[crossed] ?? Infinity) - t < TURN_CLEARANCE) {
        continue;
      }
      front.offer({ direction: next, x: x + direction.x * t, y: y + direction.y * t }, ray, ray.length + t, ray.cost + t + options.bend + crossed * options.crossing + tollTo(conflicts, t, options.crossing));
    }
  }
}

/* What one search found, and the rays it followed. */
interface Found {
  readonly points: readonly Point[] | undefined;
  readonly rays: number;
}

/* The searches meet when two opposing rays can share one straight run.
   This avoids constructing every intersection on a mostly empty map. */
function find(search: Search, source: Front, target: Front): Found {
  const { conflicts, crossings } = search.tracks;
  let answer: readonly Point[] | undefined;
  let bestCost = Infinity;
  let stop = search.budget;
  let i = 0;
  for (; i < stop; i += 1) {
    const reverse = !source.queue.size || (target.queue.size > 0 && i % 2 === 1);
    const current = reverse ? target : source;
    const other = reverse ? source : target;
    const ray = current.take();
    if (!ray) {
      if (!other.queue.size) {
        break;
      }
      continue;
    }
    if (ray.cost >= bestCost) {
      continue;
    }
    const reach = search.tracks.reach(ray, ray.previous ? 0 : 1, search.limit - ray.length);
    if (reach <= TOUCH) {
      continue;
    }
    const back = -ray.offset * DIRECTIONS + heading(ray.direction.index + LINES).index;
    let best: Leg | undefined;
    let bestPoints: readonly Point[] | undefined;
    let score = Infinity;
    for (let mate = other.lines.get(back); mate; mate = mate.next) {
      const span = -mate.start - ray.start;
      if (span < 1 - TOUCH || span > reach + (mate.previous ? 0 : 1) + TOUCH || ray.length + mate.length + span > search.limit + TOUCH) {
        continue;
      }
      let total = mate.cost + span + tollTo(conflicts, span, search.options.crossing);
      for (const crossing of crossings) {
        if (Math.abs(crossing - span) < TURN_CLEARANCE) {
          total = Infinity;
          break;
        }
        if (crossing < span) {
          total += search.options.crossing;
        }
      }
      if (total < score && ray.cost + total < bestCost) {
        const candidate = reverse ? [...path(mate).reverse(), ...path(ray)] : [...path(ray).reverse(), ...path(mate)];
        if (selfClean(candidate)) {
          score = total;
          best = mate;
          bestPoints = candidate;
        }
      }
    }
    if (best && bestPoints && ray.cost + score < bestCost) {
      if (!answer) {
        stop = Math.min(stop, i + search.options.alternatives + 1);
      }
      bestCost = ray.cost + score;
      answer = bestPoints;
      // A straight, uncrossed link between facing ports is optimal.
      if (!ray.previous && !best.previous && score === -best.start - ray.start) {
        break;
      }
    }
    if (i + 1 < stop && ray.cost + search.options.bend < bestCost) {
      branch(current, ray, reach);
    }
  }

  return { points: answer, rays: i };
}

/* How hard one search tries. With `shared` it may use the ports of routes it can displace. */
interface Effort {
  readonly budget: number;
  readonly cell: number;
  readonly costs: RayOptions;
  readonly shared?: boolean;
  readonly weight: number;
}

interface Job {
  readonly edge: RouteEdge;
  readonly limit: number;
  readonly owner: number;
  readonly reach: number;
  readonly reverse: boolean;
}

const placeOf = ({ x, y }: Point): string => `${String(x)},${String(y)}`;
const endsOf = ({ points }: RoutedEdge): readonly string[] => [points[0], points.at(-1)].flatMap((end) => end ? [placeOf(end)] : []);

/* The occupied tracks and ports, with the routes laid so far. A route laid again moves to the end of the map, which stays in the order laid. */
class Board {
  readonly laid = new Map<number, RoutedEdge>();

  tracks: Tracks;

  private readonly fixedPorts: ReadonlySet<string>;

  private readonly missing: number;

  private readonly nodes: ReadonlyMap<string, RouteNode>;

  private readonly placement: GraphGeometry;

  private readonly ports = new Set<string>();

  constructor(placement: GraphGeometry, missing: number) {
    this.fixedPorts = new Set(placement.edges.flatMap(endsOf));
    this.missing = missing;
    this.nodes = new Map(placement.nodes.map((node) => [node.id, node]));
    this.placement = placement;
    this.tracks = this.index();
  }

  private index(): Tracks {
    const tracks = new Tracks(this.placement.nodes, this.placement.subgraphs);
    tracks.restore(this.placement.edges, this.missing);

    return tracks;
  }

  get(id: string): RouteNode {
    const node = this.nodes.get(id);
    if (!node) {
      throw new Error(`missing graph node ${id}`);
    }

    return node;
  }

  /* With `shared`, include the ports of routes that may be displaced. */
  portsAt(id: string, shared: boolean): readonly Port[] {
    const turn = this.tracks.inward(id) ? LINES : 0;

    return portsOf(inPitches(boxOf(this.get(id)))).flatMap((port) => {
      const place = placeOf({ x: port.x * GRID_PITCH, y: port.y * GRID_PITCH });

      return this.fixedPorts.has(place) || (!shared && this.ports.has(place)) ? [] : [{ ...port, direction: heading(port.direction.index + turn) }];
    });
  }

  lay(owner: number, route: RoutedEdge): void {
    this.tracks.occupy(route.points, owner);
    this.laid.set(owner, route);
    for (const end of endsOf(route)) {
      this.ports.add(end);
    }
  }

  /* An interval does not record every route behind it, so index the rest again. */
  lift(owners: ReadonlySet<number>): void {
    const kept = [...this.laid].filter(([owner]) => !owners.has(owner));
    this.laid.clear();
    this.ports.clear();
    this.tracks = this.index();
    for (const [owner, route] of kept) {
      this.lay(owner, route);
    }
  }
}

/* Lay the jobs in order. The links laid first can close off every free port of a busy node, and then no search finds a way out. The link left over takes a path through them at a cost for each, and those it displaces go straight back on the queue. The toll on a route rises each time it is displaced, which stops most pairs of links trading one gap, and the cap ends the rest. Routes in the placement stay put. */
function layAll(board: Board, jobs: readonly Job[], stride: number, options: RayOptions): void {
  const relaxed: RayOptions = options.crossing > INTERACTIVE.crossing ? { ...options, crossing: INTERACTIVE.crossing } : options;
  // The first path found can push aside far more routes than it needs to, and each of those has to be laid again. Keep looking for a cheaper one.
  const thorough = { costs: { ...relaxed, alternatives: FALLBACK_STEPS }, shared: true, weight: RETRY_WEIGHT };
  const history = new Map<number, number>();
  const toll = (owner: number): number => CONFLICT_WEIGHT + HISTORY_WEIGHT * (history.get(owner) ?? 0);
  const queue = [...jobs];
  // A small update may still run every search for one link, since each may fail before the last succeeds.
  const allowance = options.patience === undefined ? Infinity : options.budget + RETRIES + options.patience * jobs.length;
  let displaced = 0;
  let rays = 0;
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { edge, limit, owner, reverse } = job;
    const a = reverse ? edge.to : edge.from;
    const b = reverse ? edge.from : edge.to;
    const from = inPitches(boxOf(board.get(a)));
    const to = inPitches(boxOf(board.get(b)));
    const { tracks } = board;
    const attempt = ({ budget, cell, costs, shared = false, weight }: Effort): readonly Point[] | undefined => {
      const search = { budget, cell, limit, options: costs, stride, tracks, weight };

      if (rays > allowance) {
        throw new NoFreeTracks(`gave up after ${String(rays)} rays, on ${edgeKey(edge)}`);
      }
      const found = find(search, new Front(search, board.portsAt(a, shared), to), new Front(search, board.portsAt(b, shared), from));
      rays += found.rays;

      return found.points;
    };
    const solve = (): readonly Point[] | undefined =>
      attempt({ budget: options.budget, cell: CELL, costs: options, weight: options.distance })
      ?? attempt({ budget: RETRY_STEPS, cell: RETRY_CELL, costs: options, weight: RETRY_WEIGHT })
      ?? attempt({ budget: FALLBACK_STEPS, cell: CELL, costs: relaxed, weight: RETRY_WEIGHT });
    const force = (): readonly Point[] | undefined => {
      tracks.charge(toll);
      const found = attempt({ ...thorough, budget: FALLBACK_STEPS, cell: RETRY_CELL })
        ?? attempt({ ...thorough, budget: FALLBACK_STEPS, cell: CELL })
        ?? attempt({ ...thorough, budget: FINE_STEPS, cell: FINE_CELL });
      tracks.charge(undefined);

      return found;
    };
    const checkpoint = (search: () => readonly Point[] | undefined): readonly Point[] | undefined => options.memo ? options.memo(edge, reverse, search) : search();
    tracks.allow(edge);
    let points = checkpoint(solve);
    if (!points && board.laid.size) {
      points = checkpoint(force);
      const blockers = tracks.blockers(points ?? []);
      displaced += blockers.size;
      if (displaced > jobs.length * MAX_DISPLACEMENTS_PER_EDGE) {
        throw new NoFreeTracks(`links kept displacing each other, the last for ${edgeKey(edge)}`);
      }
      for (const blocker of blockers) {
        history.set(blocker, (history.get(blocker) ?? 0) + 1);
      }
      board.lift(blockers);
      queue.unshift(...jobs.filter((other) => blockers.has(other.owner)));
    }
    if (!points) {
      throw new NoFreeTracks(`no free tracks for ${edgeKey(edge)}`);
    }
    board.lay(owner, { ...edge, points: reverse ? [...points].reverse() : points });
  }
}

/**
 * Fill unoccupied tracks, shortest connections first. A later link may displace an earlier one, so the first yield waits until every link has a route and each yield is final. A prefix can be resumed by passing it back as part of the placement.
 * @param placement - Boxes and any completed routes, in grid coordinates. These routes stay as they are.
 * @param edges - All distinct pairs in this version of the graph.
 * @param options - Search costs, limits and an optional checkpoint for each search.
 * @returns An iterator over new connections, with ports in the requested direction.
 * @throws NoFreeTracks if a link has no path even with the other new links out of its way, if links keep displacing each other, or if the searches run past `options.patience`.
 */
export function* routeMissing(placement: GraphGeometry, edges: readonly RouteEdge[], options: RayOptions = INTERACTIVE): Generator<RoutedEdge> {
  const board = new Board(placement, edges.length - placement.edges.length);
  const used = new Set(placement.edges.map(edgeKey));
  const { degrees } = portDemand(edges);
  const jobs = edges.filter((edge) => !used.has(edgeKey(edge))).map((edge, index): Job => ({
    edge,
    limit: detourBound(board.get(edge.from), board.get(edge.to), placement.subgraphs) / GRID_PITCH,
    owner: index + 1,
    reach: detourBound(board.get(edge.from), board.get(edge.to)),
    reverse: (degrees.get(edge.from) ?? 0) < (degrees.get(edge.to) ?? 0),
  })).sort((a, b) => a.reach - b.reach);
  const stride = 2 * Math.ceil((placement.bounds.right + placement.bounds.bottom) / GRID_PITCH) + 1;
  layAll(board, jobs, stride, options);
  yield* board.laid.values();
}

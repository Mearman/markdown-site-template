/* Geometry and edge routing shared by every drawing that must keep edges clear of boxes: the graph page and the flowcharts in articles. Pure functions of their inputs. */

const EPSILON = 1e-9;
export const TOUCH = 1e-6;

export interface Point {
  readonly x: number;
  readonly y: number;
}


export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}


function outsideBox(a: Point, b: Point, rect: Rect): boolean {
  return (
    (rect.left <= rect.right && (Math.max(a.x, b.x) <= rect.left || Math.min(a.x, b.x) >= rect.right)) ||
    (rect.top <= rect.bottom && (Math.max(a.y, b.y) <= rect.top || Math.min(a.y, b.y) >= rect.bottom))
  );
}

/**
 * Whether a segment passes through the inside of a rectangle; touching its border does not count.
 * @param a - One end of the segment.
 * @param b - The other end.
 * @param rect - The rectangle.
 * @returns True when part of the segment lies strictly inside.
 */
export function segmentHitsRect(a: Point, b: Point, rect: Rect): boolean {
  if (outsideBox(a, b, rect)) {
    return false;
  }
  let enter = 0;
  let leave = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [delta, from, low, high] of [
    [dx, a.x, rect.left, rect.right],
    [dy, a.y, rect.top, rect.bottom],
  ] as const) {
    if (Math.abs(delta) < EPSILON) {
      if (from <= low + TOUCH || from >= high - TOUCH) {
        return false;
      }
      continue;
    }
    const first = (low - from) / delta;
    const second = (high - from) / delta;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
    if (enter >= leave - TOUCH) {
      return false;
    }
  }

  return enter < leave - TOUCH;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Whether two segments properly cross: they share no end point and each straddles the other.
 * @param a - Start of the first segment.
 * @param b - End of the first segment.
 * @param c - Start of the second segment.
 * @param d - End of the second segment.
 * @returns True when the segments cross at a single interior point.
 */
export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);

  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

const START_NODE = 0;
const END_NODE = 1;
const CORNER_OFFSET = 2;
const HEAP_BRANCH = 2;

interface RectEntry {
  readonly id: string;
  readonly rect: Rect;
}

function clearExcept(a: Point, b: Point, rects: readonly RectEntry[], skip: Link): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  for (const entry of rects) {
    const { id, rect } = entry;
    if (id !== skip.from && id !== skip.to && maxX > rect.left && minX < rect.right && maxY > rect.top && minY < rect.bottom && segmentHitsRect(a, b, rect)) {
      return false;
    }
  }

  return true;
}

function clearAll(a: Point, b: Point, rects: readonly Rect[]): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  for (const rect of rects) {
    if (maxX > rect.left && minX < rect.right && maxY > rect.top && minY < rect.bottom && segmentHitsRect(a, b, rect)) {
      return false;
    }
  }

  return true;
}

interface WeightedEdge {
  readonly cost: number;
  readonly to: number;
}

interface HeapItem {
  readonly distance: number;
  readonly node: number;
}

interface VisibilitySearch {
  readonly count: number;
  readonly fromStart: readonly WeightedEdge[];
  readonly seen: readonly (readonly WeightedEdge[])[];
  readonly toEnd: readonly number[];
}

function less(a: HeapItem, b: HeapItem): boolean {
  return a.distance < b.distance || (a.distance === b.distance && a.node < b.node);
}

function shortest(search: VisibilitySearch): readonly number[] | undefined {
  const { count, fromStart, seen, toEnd } = search;
  const distance = Array.from({ length: count }, () => Number.POSITIVE_INFINITY);
  const done = Array.from({ length: count }, () => false);
  const previous = Array.from({ length: count }, (): number | undefined => undefined);
  const heap: HeapItem[] = [{ distance: 0, node: START_NODE }];
  distance[START_NODE] = 0;

  const pushHeap = (item: HeapItem): void => {
    let index = heap.length;
    heap.push(item);
    while (index > 0) {
      const parentIndex = Math.floor((index - 1) / HEAP_BRANCH);
      const parent = heap[parentIndex];
      if (parent === undefined || !less(item, parent)) {
        break;
      }
      heap[index] = parent;
      index = parentIndex;
    }
    heap[index] = item;
  };

  const popHeap = (): HeapItem | undefined => {
    const first = heap[0];
    const last = heap.pop();
    if (first === undefined || last === undefined || heap.length === 0) {
      return first;
    }
    let index = 0;
    for (;;) {
      const leftIndex = index * HEAP_BRANCH + 1;
      const rightIndex = leftIndex + 1;
      const left = heap[leftIndex];
      if (left === undefined) {
        break;
      }
      const right = heap[rightIndex];
      const childIndex = right !== undefined && less(right, left) ? rightIndex : leftIndex;
      const child = childIndex === rightIndex ? right : left;
      if (child === undefined || !less(child, last)) {
        break;
      }
      heap[index] = child;
      index = childIndex;
    }
    heap[index] = last;

    return first;
  };

  const relax = (from: number, edge: WeightedEdge): void => {
    if (done[edge.to] === true) {
      return;
    }
    const through = (distance[from] ?? Number.POSITIVE_INFINITY) + edge.cost;
    if (through < (distance[edge.to] ?? Number.POSITIVE_INFINITY)) {
      distance[edge.to] = through;
      previous[edge.to] = from;
      pushHeap({ distance: through, node: edge.to });
    }
  };

  for (;;) {
    const item = popHeap();
    if (item === undefined) {
      break;
    }
    const best = item.node;
    if (done[best] === true) {
      continue;
    }
    if (best === END_NODE) {
      break;
    }
    done[best] = true;
    const neighbours = best === START_NODE ? fromStart : (seen[best - CORNER_OFFSET] ?? []);
    for (const edge of neighbours) {
      relax(best, edge);
    }
    const endCost = toEnd[best] ?? Number.POSITIVE_INFINITY;
    if (Number.isFinite(endCost)) {
      relax(best, { cost: endCost, to: END_NODE });
    }
  }
  if (previous[END_NODE] === undefined) {
    return undefined;
  }
  const path: number[] = [];
  for (let at: number | undefined = END_NODE; at !== undefined; at = previous[at]) {
    path.unshift(at);
  }

  return path;
}

/**
 * One edge between two boxes, named by the ids of its ends.
 */
export interface Link {
  readonly from: string;
  readonly to: string;
}

/**
 * The key a route is stored under.
 * @param link - The link.
 * @returns `from>to`.
 */
export function linkKey(link: Link): string {
  return `${link.from}>${link.to}`;
}

/**
 * A rectangle grown by a margin on every side.
 * @param rect - The rectangle.
 * @param by - The margin.
 * @returns The grown rectangle.
 */
export function grow(rect: Rect, by: number): Rect {
  return { bottom: rect.bottom + by, left: rect.left - by, right: rect.right + by, top: rect.top - by };
}

/**
 * Routes every link around the boxes: the shortest path from one end's anchor to the other's that bends only at the corners of the other boxes grown by the clearance and never enters one, so a link keeps at least the clearance from every box it does not end at.
 * @param links - The links to route.
 * @param boxes - Every box by id.
 * @param anchors - The point each link starts and ends at, by box id, normally the box's centre.
 * @param clearance - The least distance a route keeps from a box it does not end at.
 * @returns Each link's polyline by `linkKey`.
 * @throws Error - when no route exists, which the caller's gap between boxes rules out.
 */
export function routeAround(links: readonly Link[], boxes: ReadonlyMap<string, Rect>, anchors: ReadonlyMap<string, Point>, clearance: number): ReadonlyMap<string, readonly Point[]> {
  const rectEntries: RectEntry[] = [...boxes].map(([id, box]) => ({ id, rect: grow(box, clearance) }));
  const allRects = rectEntries.map((entry) => entry.rect);
  /* The corners of every grown box, and which corners see each other with every box in the way, are the same for every edge, so they are worked out once. */
  const cornerPoints = rectEntries.flatMap(({ rect }) => [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ]);
  const count = cornerPoints.length + CORNER_OFFSET;
  const seen: WeightedEdge[][] = cornerPoints.map(() => []);
  for (let i = 0; i < cornerPoints.length; i += 1) {
    const p = cornerPoints[i];
    if (p === undefined) {
      continue;
    }
    for (let j = i + 1; j < cornerPoints.length; j += 1) {
      const q = cornerPoints[j];
      if (q !== undefined && clearAll(p, q, allRects)) {
        const cost = Math.hypot(p.x - q.x, p.y - q.y);
        seen[i]?.push({ cost, to: j + CORNER_OFFSET });
        seen[j]?.push({ cost, to: i + CORNER_OFFSET });
      }
    }
  }
  const routes = new Map<string, readonly Point[]>();
  for (const edge of links) {
    const a = anchors.get(edge.from);
    const b = anchors.get(edge.to);
    if (a === undefined || b === undefined) {
      continue;
    }
    if (clearExcept(a, b, rectEntries, edge)) {
      routes.set(linkKey(edge), [a, b]);
      continue;
    }
    const fromStart: WeightedEdge[] = [];
    const toEnd = Array.from({ length: count }, () => Number.POSITIVE_INFINITY);
    for (let index = 0; index < cornerPoints.length; index += 1) {
      const point = cornerPoints[index];
      if (point === undefined) {
        continue;
      }
      const node = index + CORNER_OFFSET;
      if (clearExcept(a, point, rectEntries, edge)) {
        fromStart.push({ cost: Math.hypot(a.x - point.x, a.y - point.y), to: node });
      }
      if (clearExcept(b, point, rectEntries, edge)) {
        toEnd[node] = Math.hypot(b.x - point.x, b.y - point.y);
      }
    }
    const path = shortest({ count, fromStart, seen, toEnd });
    if (path === undefined) {
      throw new Error(`no route for the edge ${linkKey(edge)}`);
    }
    const route: Point[] = [];
    for (const index of path) {
      let point: Point | undefined;
      if (index === START_NODE) {
        point = a;
      } else if (index === END_NODE) {
        point = b;
      } else {
        point = cornerPoints[index - CORNER_OFFSET];
      }
      if (point !== undefined) {
        route.push(point);
      }
    }
    routes.set(linkKey(edge), route);
  }

  return routes;
}

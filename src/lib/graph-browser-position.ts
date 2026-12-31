import type { ForceEdge, ForceNode } from './graph-force';
import { GRID_PITCH } from './graph-route-grid';
import type { Point } from './routing';

/* All lengths in this file are in pitches. A short, deterministic force
   pass finds neighbourhoods. Only snapped, separated positions survive. */
const GOLDEN_COS = -0.7373688780783197;
const GOLDEN_SIN = 0.6754902942615238;
const START_RADIUS = 23;
const ITERATIONS = 80;
const REPULSION = 41;
const SPRING = 30;
const MAX_STEP = 38;
const SOFTEN = 0.01;
const EPSILON = 1e-8;
const RING_STEP = 4;
const DEGREE_WEIGHT = 5;
// Pay up to 60 pitches of extra length to remove one estimated crossing.
const CROSSING_COST = 60;
const WIDE = 48;
const MEDIUM = 24;
const FINE = 12;
const MOVE_RADII = [WIDE, WIDE, MEDIUM, MEDIUM, FINE, FINE, FINE, FINE];
const LARGE_BOX = 30;
export const HUB_DEGREE = 30;

interface Body {
  readonly id: string;
  readonly index: number;
  readonly neighbours: Body[];
  readonly rx: number;
  readonly ry: number;
  x: number;
  y: number;
  readonly velocity: { x: number; y: number };
}

interface Spring {
  readonly a: Body;
  readonly b: Body;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const square = (n: number): number => n * n;

function gapSquared(a: Body, b: Body): number {
  return square(Math.max(0, Math.abs(a.x - b.x) - a.rx - b.rx)) + square(Math.max(0, Math.abs(a.y - b.y) - a.ry - b.ry));
}

function pushApart(a: Body, b: Body, force: number): void {
  const dx = (a.x - b.x) * force;
  const dy = (a.y - b.y) * force;
  const first = a.velocity;
  const second = b.velocity;
  first.x += dx;
  first.y += dy;
  second.x -= dx;
  second.y -= dy;
}

function settle(bodies: readonly Body[], springs: readonly Spring[]): void {
  for (let round = 0; round < ITERATIONS; round += 1) {
    for (const a of bodies) {
      for (const b of bodies) {
        if (b.index > a.index) {
          const distance = square(a.x - b.x) + square(a.y - b.y) + SOFTEN;
          pushApart(a, b, square(REPULSION) / Math.sqrt((gapSquared(a, b) + 1) * distance));
        }
      }
    }
    for (const { a, b } of springs) {
      pushApart(a, b, -Math.sqrt(gapSquared(a, b)) / SPRING);
    }
    const limit = MAX_STEP * (1 - round / ITERATIONS);
    for (const body of bodies) {
      const step = Math.min(1, limit / Math.sqrt(square(body.velocity.x) + square(body.velocity.y) + EPSILON));
      body.x += step * body.velocity.x;
      body.y += step * body.velocity.y;
      body.velocity.x = 0;
      body.velocity.y = 0;
    }
  }
}

function available(body: Body, point: Point, others: readonly Body[], minimum: number): boolean {
  for (const other of others) {
    const gap = Math.max(minimum, Math.ceil(Math.max(body.neighbours.length, other.neighbours.length) / 2));
    if (other !== body && Math.abs(point.x - other.x) < body.rx + other.rx + gap && Math.abs(point.y - other.y) < body.ry + other.ry + gap) {
      return false;
    }
  }

  return true;
}

const snap = (value: number, radius: number): number => Math.round(value - radius) + radius;

function separate(bodies: readonly Body[], minimum: number): void {
  const taken: Body[] = [];
  for (const body of bodies) {
    const x = snap(body.x, body.rx);
    const y = snap(body.y, body.ry);
    let best = Infinity;
    let next = { x, y };
    const tryAt = (cx: number, cy: number): void => {
      const distance = square(cx - body.x) + square(cy - body.y);
      if (distance < best && available(body, { x: cx, y: cy }, taken, minimum)) {
        best = distance;
        next = { x: cx, y: cy };
      }
    };
    tryAt(x, y);
    for (let r = RING_STEP; square(r) < best; r += RING_STEP) {
      for (let d = -r; d <= r; d += RING_STEP) {
        tryAt(x + d, y - r);
        tryAt(x + d, y + r);
        tryAt(x - r, y + d);
        tryAt(x + r, y + d);
      }
    }
    body.x = next.x;
    body.y = next.y;
    taken.push(body);
  }
}

function updateBounds(springs: readonly Spring[]): void {
  for (const spring of springs) {
    const { a, b } = spring;
    spring.left = Math.min(a.x, b.x);
    spring.right = Math.max(a.x, b.x);
    spring.top = Math.min(a.y, b.y);
    spring.bottom = Math.max(a.y, b.y);
  }
}

/* Count only crossings a move can change. Stop testing as soon as the
   move cannot improve the current sum of estimated crossings and length. */
function evaluate(body: Body, point: Point, springs: readonly Spring[], limit: number): number {
  const { x, y } = point;
  let cost = 0;
  for (const neighbour of body.neighbours) {
    const dx = neighbour.x - x;
    const dy = neighbour.y - y;
    const left = Math.min(x, neighbour.x);
    const right = Math.max(x, neighbour.x);
    const top = Math.min(y, neighbour.y);
    const bottom = Math.max(y, neighbour.y);
    cost += Math.sqrt(square(dx) + square(dy));
    for (const spring of springs) {
      if (spring.right <= left || spring.left >= right || spring.bottom <= top || spring.top >= bottom) {
        continue;
      }
      const { a, b } = spring;
      if (a === body || b === body || a === neighbour || b === neighbour) {
        continue;
      }
      const sideA = (a.x - x) * dy - (a.y - y) * dx;
      const sideB = (b.x - x) * dy - (b.y - y) * dx;
      if (sideA * sideB > 0) {
        continue;
      }
      const first = (x - a.x) * (b.y - a.y) - (y - a.y) * (b.x - a.x);
      const last = (neighbour.x - a.x) * (b.y - a.y) - (neighbour.y - a.y) * (b.x - a.x);
      if (first * last <= 0) {
        cost += CROSSING_COST;
      }
    }
    if (cost >= limit) {
      break;
    }
  }

  return cost;
}

function nearby(body: Body, centre: Point, radius: number): readonly Point[] {
  const points: Point[] = [];
  for (const base of [body, centre]) {
    for (let x = -1; x <= 1; x += 1) {
      for (let y = -1; y <= 1; y += 1) {
        points.push({ x: snap(base.x + x * radius, body.rx), y: snap(base.y + y * radius, body.ry) });
      }
    }
  }

  return points;
}

function refine(bodies: readonly Body[], springs: readonly Spring[], minimum: number): void {
  updateBounds(springs);
  for (const radius of MOVE_RADII) {
    for (const body of bodies) {
      const { neighbours } = body;
      if (!neighbours.length || neighbours.length > HUB_DEGREE || body.rx > LARGE_BOX) {
        continue;
      }
      let best = evaluate(body, body, springs, Infinity);
      let next: Point = body;
      const centre = {
        x: neighbours.reduce((sum, other) => sum + other.x, 0) / neighbours.length,
        y: neighbours.reduce((sum, other) => sum + other.y, 0) / neighbours.length,
      };
      for (const point of nearby(body, centre, radius)) {
        if (!available(body, point, bodies, minimum)) {
          continue;
        }
        const score = evaluate(body, point, springs, best);
        if (score < best) {
          best = score;
          next = point;
        }
      }
      if (next !== body) {
        body.x = next.x;
        body.y = next.y;
        updateBounds(springs);
      }
    }
  }
}

/**
 * Place sibling boxes on the grid, reserving wider channels around hubs.
 * @param items - One level of the compound graph.
 * @param edges - Links between its boxes.
 * @param gap - Minimum space between siblings in drawing units.
 * @returns Box centres in drawing units.
 */
export function positionInBrowser(items: readonly ForceNode[], edges: readonly ForceEdge[], gap: number): ReadonlyMap<string, Point> {
  let u = 1;
  let v = 0;
  const bodies = items.map(({ id, width, height }, index): Body => {
    const radius = START_RADIUS * Math.sqrt(index + 1);
    const x = radius * u;
    const y = radius * v;
    [u, v] = [GOLDEN_COS * u - GOLDEN_SIN * v, GOLDEN_SIN * u + GOLDEN_COS * v];

    return { id, index, neighbours: [], velocity: { x: 0, y: 0 }, rx: width / (2 * GRID_PITCH), ry: height / (2 * GRID_PITCH), x, y };
  });
  const lookup = new Map(bodies.map((body) => [body.id, body]));
  const springs = edges.map(({ from, to }): Spring => {
    const a = lookup.get(from);
    const b = lookup.get(to);
    if (!a || !b) {
      throw new Error('edge leaves the layout');
    }
    a.neighbours.push(b);
    b.neighbours.push(a);

    return { a, b, bottom: 0, left: 0, right: 0, top: 0 };
  });
  settle(bodies, springs);
  const priority = (body: Body): number => Math.max(body.rx, body.ry, body.neighbours.length * DEGREE_WEIGHT);
  bodies.sort((a, b) => priority(b) - priority(a));
  const minimum = gap / GRID_PITCH;
  separate(bodies, minimum);
  refine(bodies, springs, minimum);

  return new Map(bodies.map((body) => [body.id, { x: body.x * GRID_PITCH, y: body.y * GRID_PITCH }]));
}

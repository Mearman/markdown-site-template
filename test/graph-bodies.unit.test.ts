import { describe, expect, it } from 'vitest';

import { FEATURE, KIND_BODIES, endOnOutline, outlineOf } from '../src/lib/graph-bodies';
import type { Outline } from '../src/lib/graph-bodies';
import { NODE_KINDS } from '../src/lib/graph-kinds';
import { NODE_SIZES } from '../src/lib/graph-label';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import type { Point } from '../src/lib/routing';

const OUTLINES: readonly Outline[] = [...new Set(NODE_KINDS.map((kind) => KIND_BODIES[kind].outline))];
const half = 2;
/* How far a drawn point may sit from where it is computed to be: points are drawn to a thousandth of a unit. */
const near = 1e-3;
/* Exercise every outline across all supported body sizes, centred off the origin. */
const boxes = Object.values(NODE_SIZES).map((size) => ({ ...size, x: 300, y: 200 }));

function offOutline(point: Point, outline: readonly Point[]): number {
  return Math.min(
    ...outline.map((start, index) => {
      const end = outline[(index + 1) % outline.length] ?? start;
      const along = { x: end.x - start.x, y: end.y - start.y };
      const length = along.x * along.x + along.y * along.y;
      const share = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - start.x) * along.x + (point.y - start.y) * along.y) / length));

      return Math.hypot(point.x - (start.x + share * along.x), point.y - (start.y + share * along.y));
    }),
  );
}

/* Whether a point is inside a closed outline, by the crossings of a ray from it to the right. */
function inside(point: Point, outline: readonly Point[]): boolean {
  let crossings = 0;
  for (const [index, a] of outline.entries()) {
    const b = outline[(index + 1) % outline.length] ?? a;
    if (a.y > point.y !== b.y > point.y && point.x < a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y)) {
      crossings += 1;
    }
  }

  return crossings % half === 1;
}

/* Every grid vertex on a box's boundary but its corners, each with every step an edge can arrive at it by, straight in through its side or one octant either side of straight in, and the side's outward normal: the ports the router can end an edge on and the last steps it can take. */
function ports(box: (typeof boxes)[number]): readonly { readonly before: Point; readonly end: Point; readonly normal: Point }[] {
  const left = box.x - box.width / half;
  const top = box.y - box.height / half;
  const right = left + box.width;
  const bottom = top + box.height;
  const along = (from: number, to: number): readonly number[] => Array.from({ length: (to - from) / GRID_PITCH - 1 }, (_, step) => from + (step + 1) * GRID_PITCH);
  const arrivals = (end: Point, normal: Point): readonly { readonly before: Point; readonly end: Point; readonly normal: Point }[] =>
    [-1, 0, 1].map((slant) => ({ before: { x: end.x + (normal.x + (normal.x === 0 ? slant : 0)) * GRID_PITCH, y: end.y + (normal.y + (normal.y === 0 ? slant : 0)) * GRID_PITCH }, end, normal }));

  return [
    ...along(left, right).flatMap((x) => [...arrivals({ x, y: top }, { x: 0, y: -1 }), ...arrivals({ x, y: bottom }, { x: 0, y: 1 })]),
    ...along(top, bottom).flatMap((y) => [...arrivals({ x: left, y }, { x: -1, y: 0 }), ...arrivals({ x: right, y }, { x: 1, y: 0 })]),
  ];
}

describe('node bodies', () => {
  it('gives every kind a body, and every pair of kinds a different outline or fill', () => {
    for (const [index, a] of NODE_KINDS.entries()) {
      for (const b of NODE_KINDS.slice(index + 1)) {
        const one = KIND_BODIES[a];
        const two = KIND_BODIES[b];

        expect(one.outline !== two.outline || one.fill !== two.fill, `${a} and ${b}`).toBe(true);
      }
    }
  });

  it('gives no two kinds the same outline, so each is told by its silhouette alone', () => {
    expect(OUTLINES.length).toBe(NODE_KINDS.length);
  });

  it('draws each outline inside its bounding box, touching all four sides', () => {
    for (const outline of OUTLINES) {
      for (const box of boxes) {
        const points = outlineOf(outline, box);
        const xs = points.map((point) => point.x);
        const ys = points.map((point) => point.y);

        expect(Math.min(...xs), outline).toBeCloseTo(box.x - box.width / half);
        expect(Math.max(...xs), outline).toBeCloseTo(box.x + box.width / half);
        expect(Math.min(...ys), outline).toBeCloseTo(box.y - box.height / half);
        expect(Math.max(...ys), outline).toBeCloseTo(box.y + box.height / half);
      }
    }
  });

  it('holds the room the label is drawn in: the box less the reach of the feature at each side and the inset above and below', () => {
    const inset = 6;
    for (const outline of OUTLINES) {
      for (const box of boxes) {
        const points = outlineOf(outline, box);
        for (const x of [box.x - box.width / half + FEATURE, box.x + box.width / half - FEATURE]) {
          for (const y of [box.y - box.height / half + inset, box.y + box.height / half - inset]) {
            expect(inside({ x, y }, points), `${outline} at ${String(x - box.x)}, ${String(y - box.y)}`).toBe(true);
          }
        }
      }
    }
  });

  it('emits no duplicate consecutive vertices at any grid-aligned box size', () => {
    for (const outline of OUTLINES) {
      for (const box of boxes) {
        const points = outlineOf(outline, box);
        for (const [index, point] of points.entries()) {
          const next = points[(index + 1) % points.length];
          expect(point.x === next?.x && point.y === next.y, `${outline} ${String(box.width)}x${String(box.height)}`).toBe(false);
        }
      }
    }
  });

  it('ends an edge arriving at any port of the bounding box, straight or slanted, on the outline, carried on in its own direction no further than the reach of the feature along it', () => {
    for (const outline of OUTLINES) {
      for (const box of boxes) {
        const points = outlineOf(outline, box);
        for (const { before, end, normal } of ports(box)) {
          const hit = endOnOutline(end, before, points);
          const along = { x: end.x - before.x, y: end.y - before.y };
          const moved = { x: hit.x - end.x, y: hit.y - end.y };

          expect(offOutline(hit, points), `${outline} from ${String(end.x)}, ${String(end.y)}`).toBeLessThan(near);
          expect(Math.abs(moved.x * along.y - moved.y * along.x) / Math.hypot(along.x, along.y), `${outline} from ${String(end.x)}, ${String(end.y)}`).toBeLessThan(near);
          expect(moved.x * along.x + moved.y * along.y, `${outline} from ${String(end.x)}, ${String(end.y)}`).toBeGreaterThanOrEqual(0);
          /* The outline lies within the feature's reach of the box along the side's normal, so along a slanted arrival it lies within that reach over the arrival's share of the normal. */
          const reach = (FEATURE * Math.hypot(along.x, along.y)) / Math.abs(along.x * normal.x + along.y * normal.y);
          expect(Math.hypot(moved.x, moved.y), `${outline} from ${String(end.x)}, ${String(end.y)}`).toBeLessThanOrEqual(reach + near);
        }
      }
    }
  });
});

import { describe, expect, it } from 'vitest';

import { MIN_BEND_SPACING, NODE_CLEARANCE, TRACK_CLEARANCE, bendDegrees, boxOf, checkRoutes, checkSharedGrid, countCrossings, isOctilinear, isOnOctilinearGrid, octileDistance, polylineLength, segmentDistance, segmentsMeet, simplify, visitNearbySegments } from '../src/lib/graph-route-check';
import type { RouteNode, RoutedEdge } from '../src/lib/graph-route-check';
import type { Point } from '../src/lib/routing';
import { segmentHitsRect } from '../src/lib/routing';

/* Two boxes side by side with a third between them, so a straight edge from the first to the second passes through the third. */
const nodes: readonly RouteNode[] = [
  { height: 20, id: 'a', width: 40, x: 0, y: 0 },
  { height: 20, id: 'b', width: 40, x: 300, y: 0 },
  { height: 20, id: 'c', width: 40, x: 150, y: 0 },
];
const middle = nodes[2] ?? { height: 0, id: '', width: 0, x: 0, y: 0 };

const origin: Point = { x: 0, y: 0 };

/* Turns at a bend, in degrees. */
const OCTANT = 45;
const RIGHT = 90;
const SHARP = 135;
const REVERSAL = 180;

/* A spacing for hand-made routes: the box margin a route starts from, and the drop of a diagonal that crosses a track well clear of its bends. */
const GRID = 10;
const DROP = 28;

describe('isOctilinear', () => {
  it('accepts horizontal, vertical and 45 degree segments', () => {
    expect(isOctilinear(origin, { x: 5, y: 0 })).toBe(true);
    expect(isOctilinear(origin, { x: 0, y: -5 })).toBe(true);
    expect(isOctilinear(origin, { x: 5, y: 5 })).toBe(true);
    expect(isOctilinear(origin, { x: -5, y: 5 })).toBe(true);
  });

  it('rejects any other angle and a zero-length segment', () => {
    expect(isOctilinear(origin, { x: 5, y: 4 })).toBe(false);
    expect(isOctilinear(origin, { x: 5, y: 5.000_001 })).toBe(false);
    expect(isOctilinear({ x: 1, y: 1 }, { x: 1, y: 1 })).toBe(false);
  });
});

describe('segmentHitsRect', () => {
  const rect = { bottom: 10, left: 0, right: 10, top: 0 };

  it('counts a segment through the inside', () => {
    expect(segmentHitsRect({ x: -5, y: 5 }, { x: 15, y: 5 }, rect)).toBe(true);
    expect(segmentHitsRect({ x: 5, y: 5 }, { x: 6, y: 6 }, rect)).toBe(true);
  });

  it('does not count a segment along the border, through a corner or ending on the border', () => {
    expect(segmentHitsRect({ x: -5, y: 0 }, { x: 15, y: 0 }, rect)).toBe(false);
    expect(segmentHitsRect({ x: -5, y: 5 }, { x: 5, y: -5 }, rect)).toBe(false);
    expect(segmentHitsRect({ x: -5, y: 5 }, { x: 0, y: 5 }, rect)).toBe(false);
  });

  it('does not count a degenerate segment on the border', () => {
    const onBorder = { x: 0, y: 5 };

    expect(segmentHitsRect(onBorder, onBorder, rect)).toBe(false);
  });
});

describe('segment meeting and distance', () => {
  const along = { a: origin, b: { x: 10, y: 0 } };

  it('sees crossings, touches, shared ends and collinear overlaps as meetings', () => {
    expect(segmentsMeet(origin, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    expect(segmentsMeet(along.a, along.b, { x: 5, y: 0 }, { x: 5, y: 5 })).toBe(true);
    expect(segmentsMeet(along.a, along.b, along.b, { x: 20, y: 5 })).toBe(true);
    expect(segmentsMeet(along.a, along.b, { x: 5, y: 0 }, { x: 15, y: 0 })).toBe(true);
    expect(segmentsMeet(along.a, along.b, { x: 11, y: 0 }, { x: 15, y: 0 })).toBe(false);
  });

  it('measures parallel tracks and a diagonal passing a corner', () => {
    const track = { x: 0, y: 7 };
    const corner = { x: 10, y: 0 };

    expect(segmentDistance(along.a, along.b, track, { x: 10, y: 7 })).toBe(track.y);
    expect(segmentDistance(origin, { x: 10, y: 10 }, corner, { x: 20, y: 0 })).toBeCloseTo(corner.x / Math.SQRT2);
    expect(segmentDistance(along.a, along.b, { x: 3, y: 0 }, { x: 4, y: 0 })).toBe(0);
  });
});

describe('simplify, length and octile distance', () => {
  it('merges straight runs and drops repeated points', () => {
    const end = { x: 10, y: 0 };
    const bend = { x: 15, y: 5 };

    expect(simplify([origin, { x: 5, y: 0 }, { x: 5, y: 0 }, end, bend])).toEqual([origin, end, bend]);
  });

  it('keeps a reversal, which is a bend and not a straight run', () => {
    expect(simplify([origin, { x: 10, y: 0 }, { x: 5, y: 0 }])).toHaveLength(['start', 'turn', 'end'].length);
  });

  it('measures a polyline and the octilinear distance', () => {
    const corner = { x: 3, y: 0 };
    const end = { x: 3, y: 4 };
    const far = { x: 10, y: 4 };

    expect(polylineLength([origin, corner, end])).toBe(corner.x + end.y);
    expect(octileDistance(origin, far)).toBeCloseTo(far.x - far.y + far.y * Math.SQRT2);
  });
});

describe('countCrossings', () => {
  it('counts two straight lines that cross once', () => {
    expect(countCrossings([[origin, { x: 10, y: 10 }], [{ x: 0, y: 10 }, { x: 10, y: 0 }]])).toBe(1);
  });

  it('does not count lines that meet only at a shared end, but counts a crossing at a bend of one once', () => {
    expect(countCrossings([[origin, { x: 10, y: 0 }], [origin, { x: 0, y: 10 }]])).toBe(0);
    expect(countCrossings([[{ x: 0, y: 5 }, { x: 5, y: 5 }, { x: 10, y: 10 }], [{ x: 5, y: 0 }, { x: 5, y: 20 }]])).toBe(1);
  });

  it('counts a polyline that crosses another twice as two', () => {
    expect(countCrossings([[origin, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }], [{ x: -5, y: 5 }, { x: 15, y: 5 }]])).toBe(2);
  });
});

describe('checkRoutes', () => {
  const around: RoutedEdge = { from: 'a', points: [{ x: 0, y: -10 }, { x: 0, y: -30 }, { x: 10, y: -40 }, { x: 290, y: -40 }, { x: 300, y: -30 }, { x: 300, y: -10 }], to: 'b' };
  const rules = (routes: readonly RoutedEdge[]): readonly string[] => checkRoutes(nodes, routes).map((violation) => violation.rule);

  it('accepts an edge that goes round the node in its way', () => {
    expect(checkRoutes(nodes, [around])).toEqual([]);
  });

  it('reports a hand-made route through a node', () => {
    expect(rules([{ from: 'a', points: [{ x: 20, y: 0 }, { x: 280, y: 0 }], to: 'b' }])).toEqual(['node']);
  });

  it('reports a route that passes a node inside the clearance but outside the box', () => {
    const clear = boxOf(middle).top - NODE_CLEARANCE / 2;
    const fromRight = boxOf(nodes[0] ?? middle).right;
    const toLeft = boxOf(nodes[1] ?? middle).left;

    expect(
      rules([
        {
          from: 'a',
          points: [
            { x: fromRight, y: 0 },
            { x: 40, y: 0 },
            { x: 55, y: clear },
            { x: 245, y: clear },
            { x: 260, y: 0 },
            { x: toLeft, y: 0 },
          ],
          to: 'b',
        },
      ]),
    ).toEqual(['node']);
  });

  it('reports a segment that is not octilinear', () => {
    expect(rules([{ from: 'a', points: [{ x: 0, y: -10 }, { x: 10, y: -40 }, { x: 290, y: -40 }, { x: 300, y: -30 }, { x: 300, y: -10 }], to: 'b' }])).toContain('octilinear');
  });

  it('reports an end off the boundary of its node and a route through its own node', () => {
    const found = rules([{ from: 'a', points: [origin, { x: 0, y: -40 }, { x: 300, y: -40 }, { x: 300, y: -10 }], to: 'b' }]);

    expect(found).toContain('endpoint');
    expect(found).toContain('own-node');
  });

  it('reports two parallel tracks closer than the track clearance and accepts them at the clearance', () => {
    /* Up from a, along at height y, then down a diagonal that crosses the track of `around` well clear of its bends, to the top of c. */
    const track = (y: number): RoutedEdge => ({ from: 'a', points: [{ x: -GRID, y: -GRID }, { x: -GRID, y: y + GRID }, { x: 0, y }, { x: middle.x - DROP, y }, { x: middle.x, y: y + DROP }, { x: middle.x, y: -GRID }], to: 'c' });
    const level = -40;

    expect(rules([around, track(level - TRACK_CLEARANCE + 1)])).toContain('clearance');
    expect(rules([around, track(level - TRACK_CLEARANCE)]).filter((rule) => rule === 'clearance')).toEqual([]);
  });

  it('reports collinear overlapping segments of different edges', () => {
    expect(rules([around, { from: 'c', points: [{ x: 150, y: -10 }, { x: 150, y: -40 }, { x: 250, y: -40 }, { x: 250, y: -60 }], to: 'b' }])).toContain('clearance');
  });

  it('accepts a clean crossing and counts it', () => {
    const crossing: RoutedEdge = {
      from: 'c',
      points: [
        { x: 150, y: -10 },
        { x: 150, y: -60 },
        { x: 160, y: -70 },
        { x: 240, y: -70 },
        { x: 250, y: -60 },
        { x: 250, y: -20 },
        { x: 270, y: 0 },
        { x: 280, y: 0 },
      ],
      to: 'b',
    };

    expect(checkRoutes(nodes, [around, crossing])).toEqual([]);
    expect(countCrossings([around.points, crossing.points])).toBe(2);
  });

  it('reports a second edge between the same two nodes', () => {
    expect(rules([around, { from: 'b', points: [{ x: 300, y: -10 }, { x: 300, y: -80 }, { x: 0, y: -80 }, { x: 0, y: -10 }], to: 'a' }])).toContain('duplicate');
  });

  it('reports a bend of 90 degrees and one of 135 degrees, and accepts bends of 45 degrees', () => {
    const right: RoutedEdge = { from: 'a', points: [{ x: 20, y: 0 }, { x: 60, y: 40 }, { x: 100, y: 0 }, { x: 140, y: 40 }, { x: 140, y: 100 }], to: 'b' };
    const sharp: RoutedEdge = { from: 'a', points: [{ x: 20, y: 0 }, { x: 60, y: 0 }, { x: 30, y: 30 }, { x: 30, y: 100 }], to: 'b' };
    const gentle: RoutedEdge = { from: 'a', points: [{ x: 20, y: 0 }, { x: 40, y: 0 }, { x: 80, y: 40 }, { x: 80, y: 100 }], to: 'b' };
    const bends = (route: RoutedEdge): readonly string[] => rules([route]).filter((rule) => rule === 'bend');

    expect(bendDegrees(right.points)).toEqual([RIGHT, RIGHT, OCTANT]);
    expect(bendDegrees(sharp.points)).toEqual([SHARP, OCTANT]);
    expect(bendDegrees(gentle.points)).toEqual([OCTANT, OCTANT]);
    expect(bends(right)).toEqual(['bend', 'bend']);
    expect(bends(sharp)).toEqual(['bend']);
    expect(bends(gentle)).toEqual([]);
  });

  it('reports a reversal, which turns through 180 degrees', () => {
    expect(bendDegrees([origin, { x: 10, y: 0 }, { x: 5, y: 0 }])).toEqual([REVERSAL]);
  });

  it('reports a segment between two bends shorter than the bend spacing, and accepts one at it', () => {
    const bend = { x: 40, y: 0 };
    const run = (length: number): RoutedEdge => ({ from: 'a', points: [{ x: 20, y: 0 }, bend, { x: bend.x + length, y: length }, { x: bend.x + length, y: 100 }], to: 'b' });
    const runs = (route: RoutedEdge): readonly string[] => rules([route]).filter((rule) => rule === 'run');

    expect(runs(run(MIN_BEND_SPACING / Math.SQRT2 - 1))).toEqual(['run']);
    expect(runs(run(MIN_BEND_SPACING / Math.SQRT2))).toEqual([]);
  });

  it('reports an edge that leaves or enters its box at a slant, along a side or at a corner, and accepts one that leaves and enters perpendicularly', () => {
    const ports = (points: readonly Point[]): readonly string[] => rules([{ from: 'a', points, to: 'b' }]).filter((rule) => rule === 'port');

    expect(ports([{ x: 0, y: -10 }, { x: 40, y: -10 }, { x: 60, y: -30 }, { x: 260, y: -30 }, { x: 280, y: -10 }, { x: 290, y: -10 }])).toEqual(['port', 'port']);
    expect(ports([{ x: 0, y: -10 }, { x: 20, y: -30 }, { x: 270, y: -30 }, { x: 290, y: -10 }])).toEqual(['port', 'port']);
    expect(ports([{ x: 20, y: -10 }, { x: 20, y: -30 }, { x: 280, y: -30 }, { x: 280, y: -10 }])).toEqual(['port', 'port']);
    expect(ports(around.points)).toEqual([]);
  });

  it('reports an edge to a node that is not in the drawing', () => {
    expect(rules([{ from: 'a', points: [{ x: 0, y: -10 }, { x: 0, y: -40 }], to: 'z' }])).toEqual(['unknown-node']);
  });
});

describe('isOnOctilinearGrid and checkSharedGrid', () => {
  const PITCH = 14;
  const SPAN = 3;
  const LONG = 4;
  const STUB_OFFSET = 4.5;
  const TRIM_OFFSET = 3.25;

  it('accepts horizontal, vertical and 45 degree segments on the shared grid and rejects off-grid lines', () => {
    const diagStart = Math.SQRT2 * PITCH;

    expect(isOnOctilinearGrid({ x: 0, y: PITCH }, { x: SPAN * PITCH, y: PITCH }, PITCH)).toBe(true);
    expect(isOnOctilinearGrid({ x: 2 * PITCH, y: 0 }, { x: 2 * PITCH, y: 2 * PITCH }, PITCH)).toBe(true);
    expect(isOnOctilinearGrid({ x: diagStart, y: 0 }, { x: diagStart + SPAN * PITCH, y: SPAN * PITCH }, PITCH)).toBe(true);
    expect(isOnOctilinearGrid({ x: 0, y: diagStart }, { x: diagStart, y: 0 }, PITCH)).toBe(true);

    expect(isOnOctilinearGrid({ x: PITCH, y: 0 }, { x: SPAN * PITCH, y: 2 * PITCH }, PITCH)).toBe(false);
    expect(isOnOctilinearGrid({ x: 0, y: PITCH / 2 }, { x: 2 * PITCH, y: PITCH / 2 }, PITCH)).toBe(false);
    expect(isOnOctilinearGrid({ x: PITCH / 2, y: 0 }, { x: PITCH / 2, y: 2 * PITCH }, PITCH)).toBe(false);
    expect(isOnOctilinearGrid({ x: PITCH / 2, y: 0 }, { x: (SPAN * PITCH) / 2, y: PITCH }, PITCH)).toBe(false);
    expect(isOnOctilinearGrid({ x: 0, y: PITCH / 2 }, { x: PITCH, y: (SPAN * PITCH) / 2 }, PITCH)).toBe(false);
    expect(isOnOctilinearGrid({ x: 0, y: 0 }, { x: PITCH, y: 2 * PITCH }, PITCH)).toBe(false);
  });

  it('accepts routed edges on the shared grid and rejects off-grid bends or tracks', () => {
    const onGridRoute: RoutedEdge = {
      from: 'a',
      points: [
        { x: 0, y: PITCH },
        { x: PITCH, y: PITCH },
        { x: 2 * PITCH, y: 2 * PITCH },
        { x: 2 * PITCH, y: LONG * PITCH },
      ],
      to: 'b',
    };
    const shiftedTrack: RoutedEdge = {
      from: 'a',
      points: [
        { x: 0, y: PITCH / 2 },
        { x: 2 * PITCH, y: PITCH / 2 },
      ],
      to: 'b',
    };
    const offGridBend: RoutedEdge = {
      from: 'a',
      points: [
        { x: 0, y: PITCH },
        { x: PITCH / 2, y: PITCH },
        { x: (SPAN * PITCH) / 2, y: 2 * PITCH },
        { x: (SPAN * PITCH) / 2, y: SPAN * PITCH },
      ],
      to: 'b',
    };

    expect(checkSharedGrid([onGridRoute], PITCH)).toEqual([]);
    expect(checkSharedGrid([shiftedTrack], PITCH).map((violation) => violation.rule)).toContain('grid');
    expect(checkSharedGrid([offGridBend], PITCH).map((violation) => violation.rule)).toContain('grid');
  });

  it('allows non-grid endpoints along on-grid terminal segments only when endpointsOnVertices is false', () => {
    const extended: RoutedEdge = {
      from: 'a',
      points: [
        { x: STUB_OFFSET, y: PITCH },
        { x: PITCH, y: PITCH },
        { x: 2 * PITCH, y: 2 * PITCH },
        { x: 2 * PITCH, y: LONG * PITCH - TRIM_OFFSET },
      ],
      to: 'b',
    };
    const extendedOffGridLine: RoutedEdge = {
      from: 'a',
      points: [
        { x: STUB_OFFSET, y: PITCH / 2 },
        { x: PITCH, y: PITCH / 2 },
        { x: 2 * PITCH, y: 2 * PITCH },
      ],
      to: 'b',
    };

    expect(checkSharedGrid([extended], PITCH)).not.toEqual([]);
    expect(checkSharedGrid([extended], PITCH, { endpointsOnVertices: false })).toEqual([]);
    expect(checkSharedGrid([extendedOffGridLine], PITCH, { endpointsOnVertices: false })).not.toEqual([]);
  });
});

describe('the sweep for nearby segments', () => {
  it('separates long parallel diagonals without losing pairs on the clearance boundary', () => {
    const diagonal = (offset: number) => ({
      a: { x: 0, y: offset * Math.SQRT2 }, b: { x: DROP, y: DROP + offset * Math.SQRT2 }, offset,
    });
    const items = [diagonal(0), diagonal(TRACK_CLEARANCE), diagonal(2 * TRACK_CLEARANCE)];
    const pairs: number[][] = [];
    visitNearbySegments(items, TRACK_CLEARANCE, (one, two) => {
      pairs.push([one.offset, two.offset]);
    });
    expect(pairs).toEqual([[0, TRACK_CLEARANCE], [TRACK_CLEARANCE, 2 * TRACK_CLEARANCE]]);
  });

  it('visits each possible crossing or clearance conflict once, including vertical runs and the exact margin', () => {
    const vertical = (x: number) => ({ a: { x, y: -GRID }, b: { x, y: GRID }, id: String(x) });
    const items = [vertical(TRACK_CLEARANCE), vertical(0), vertical(DROP), { a: origin, b: { x: -GRID, y: 0 }, id: 'h' }];
    const pairs = (margin: number): string[] => {
      const found: string[] = [];
      visitNearbySegments(items, margin, (one, two) => {
        found.push([one.id, two.id].sort().join('/'));
      });

      return found.sort();
    };

    expect(pairs(0)).toEqual(['0/h']);
    expect(pairs(TRACK_CLEARANCE)).toEqual(['0/9', '0/h', '9/h']);
  });
});

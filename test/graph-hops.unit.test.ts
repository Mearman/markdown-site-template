import { describe, expect, it } from 'vitest';

import { HOP_RADIUS, hoppedPathData, hopsOf } from '../src/lib/graph-hops';
import type { HopEdge } from '../src/lib/graph-hops';
import { GRID_PITCH } from '../src/lib/graph-route-grid';
import { NODE_CLEARANCE } from '../src/lib/graph-route-check';

/* How far each test edge reaches either side of the origin: two grid steps. */
const REACH = 2 * GRID_PITCH;

/* A plus of a horizontal and a vertical edge, and two diagonals through the same centre, so every pair of the four orientations crosses once there. */
const horizontal: HopEdge = { id: 'h', points: [{ x: -REACH, y: 0 }, { x: REACH, y: 0 }] };
const vertical: HopEdge = { id: 'v', points: [{ x: 0, y: -REACH }, { x: 0, y: REACH }] };
const falling: HopEdge = { id: 'f', points: [{ x: -REACH, y: -REACH }, { x: REACH, y: REACH }] };
const rising: HopEdge = { id: 'r', points: [{ x: -REACH, y: REACH }, { x: REACH, y: -REACH }] };
/* Every pair of the four edges crosses once, at the origin. */
const PAIRS = 6;

describe('hopsOf', () => {
  it('hops each crossing exactly once, on the segment whose orientation ranks first: horizontal, falling diagonal, rising diagonal, then vertical', () => {
    expect(hopsOf([horizontal, vertical]).map((hop) => hop.edge)).toEqual(['h']);
    expect(hopsOf([vertical, falling]).map((hop) => hop.edge)).toEqual(['f']);
    expect(hopsOf([rising, falling]).map((hop) => hop.edge)).toEqual(['f']);
    expect(hopsOf([vertical, rising]).map((hop) => hop.edge)).toEqual(['r']);
    expect(hopsOf([horizontal, rising]).map((hop) => hop.edge)).toEqual(['h']);
  });

  it('gives the same hops whatever order the edges come in', () => {
    const edges = [horizontal, vertical, falling, rising];
    const expected = hopsOf(edges);

    expect(expected).toHaveLength(PAIRS);
    expect(hopsOf([...edges].reverse())).toEqual(expected);
    expect(hopsOf([falling, horizontal, rising, vertical])).toEqual(expected);
  });

  it('puts no hop where two edges only meet at an end or a bend, or where one edge bends', () => {
    const corner: HopEdge = { id: 'c', points: [{ x: 0, y: 0 }, { x: REACH, y: 0 }, { x: REACH, y: REACH }] };
    const touching: HopEdge = { id: 't', points: [{ x: REACH, y: 0 }, { x: 2 * REACH, y: 0 }] };

    expect(hopsOf([corner, touching])).toEqual([]);
  });

  it('keeps the hop radius inside the room an edge has from a box it passes and between two crossings on one diagonal', () => {
    expect(HOP_RADIUS).toBeLessThanOrEqual(GRID_PITCH - NODE_CLEARANCE);
    expect(2 * HOP_RADIUS).toBeLessThan(GRID_PITCH / Math.SQRT2);
  });
});

describe('hoppedPathData', () => {
  it('draws a straight polyline unchanged without hops', () => {
    expect(hoppedPathData(vertical.points, [])).toBe(`M0 ${String(-REACH)}L0 ${String(REACH)}`);
  });

  it('jumps each hop with a semicircle of the hop radius centred on the crossing, bulging up the screen whichever way the segment runs', () => {
    const at = { x: 0, y: 0 };
    const rightward = hoppedPathData(horizontal.points, [at]);
    const leftward = hoppedPathData([...horizontal.points].reverse(), [at]);
    const r = String(HOP_RADIUS);

    expect(rightward).toBe(`M${String(-REACH)} 0L-${r} 0A${r} ${r} 0 0 1 ${r} 0L${String(REACH)} 0`);
    expect(leftward).toBe(`M${String(REACH)} 0L${r} 0A${r} ${r} 0 0 0 -${r} 0L${String(-REACH)} 0`);
  });

  it('hops every crossing of a segment in order along it', () => {
    const long: HopEdge = { id: 'l', points: [{ x: -REACH, y: 0 }, { x: 2 * REACH, y: 0 }] };
    const data = hoppedPathData(long.points, [{ x: REACH, y: 0 }, { x: 0, y: 0 }]);
    const arcs = [...data.matchAll(/A\S+ \S+ 0 0 1 (\S+) /gu)].map((match) => Number(match[1]));

    expect(arcs).toEqual([HOP_RADIUS, REACH + HOP_RADIUS]);
  });
});

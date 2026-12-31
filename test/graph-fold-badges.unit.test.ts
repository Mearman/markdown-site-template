import { describe, expect, it } from 'vitest';

import type { GraphDrawing } from '../src/lib/graph-drawing-view';
import { BADGE_HEIGHT, badgeBoxes } from '../src/lib/graph-fold-badges';
import { boxOf, rectsOverlap } from '../src/lib/graph-route-check';
import { segmentHitsRect } from '../src/lib/routing';

function hub({ id, count, y }: { id: string; count: number; y: number }) {
  return { count, height: 56, id, kind: 'tag' as const, label: id, lines: [id], url: '/tags/' + id, width: 140, x: 300, y };
}

const one = hub({ count: 32, id: 'one', y: 300 });
const two = hub({ count: 2, id: 'two', y: 400 });
const drawing: GraphDrawing = { edges: [], height: 700, nodes: [one, two], subgraphs: [], width: 800 };
const phone = 0.03;
const desktop = 0.12;

describe('counts beside collapsed groups', () => {
  it('keeps the same readable size across zooms and stays clear of all other nodes and counts', () => {
    for (const scale of [phone, desktop, 1]) {
      const boxes = [...badgeBoxes(drawing, [one, two], scale).values()];
      expect(boxes).toHaveLength(2);
      for (const [i, box] of boxes.entries()) {
        expect((box.bottom - box.top) * scale).toBeCloseTo(BADGE_HEIGHT);
        expect(drawing.nodes.some((node) => rectsOverlap(boxOf(node), box))).toBe(false);
        expect(boxes.slice(i + 1).some((other) => rectsOverlap(box, other))).toBe(false);
      }
    }
  });

  it('uses the other side if a route runs above the hub and omits a count if neither side is clear', () => {
    const a = { x: 0, y: 250 };
    const b = { x: 800, y: 250 };
    const edges = [{ from: 'left', hops: [], id: 'link', points: [a, b], to: 'right' }];
    const open = badgeBoxes({ ...drawing, edges }, [one], 1).get(one.id);
    expect(open).toBeDefined();
    expect(open && segmentHitsRect(a, b, open)).toBe(false);
    expect(badgeBoxes({ ...drawing, edges }, [one], desktop).size).toBe(0);
  });
});

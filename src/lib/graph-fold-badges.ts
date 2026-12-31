import type { DrawnNode } from '../components/GraphMarks';
import type { GraphDrawing } from './graph-drawing-view';
import { HOP_RADIUS } from './graph-hops';
import { boxOf, headerBoxOf, rectsOverlap, segmentsOf } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import { grow, segmentHitsRect } from './routing';
import type { Rect } from './routing';

export type FoldHub = DrawnNode & { readonly count: number };

export const FOLD_INSET = GRID_PITCH / 2;
export const BADGE_HEIGHT = 24;
const DIGIT_WIDTH = 8;
const SIDE_PADDING = 5;
const BADGE_GAP = 2;

/**
 * Place readable counts in free space touching the hub's top or bottom edge.
 * Give the largest groups first choice. When the map is too dense for a
 * count, the group's button is still available in the toolbar and panel.
 * @param drawing - Visible marks, in drawing units.
 * @param hubs - Group owners, largest group first.
 * @param scale - CSS pixels per drawing unit at this zoom.
 * @returns One rectangle per count that fits, in drawing units.
 */
export function badgeBoxes(drawing: GraphDrawing, hubs: readonly FoldHub[], scale: number): ReadonlyMap<string, Rect> {
  const occupied = [...drawing.nodes.map((node) => boxOf(node)), ...drawing.subgraphs.map(headerBoxOf)];
  const segments = drawing.edges.flatMap(({ points }) => segmentsOf(points));
  const clear = (box: Rect): boolean => {
    if (occupied.some((other) => rectsOverlap(other, box))) {
      return false;
    }
    const padded = grow(box, HOP_RADIUS);

    return !segments.some(([a, b]) => Math.max(a.y, b.y) >= padded.top && Math.min(a.y, b.y) <= padded.bottom
      && Math.max(a.x, b.x) >= padded.left && Math.min(a.x, b.x) <= padded.right && segmentHitsRect(a, b, padded));
  };
  const badges = new Map<string, Rect>();
  const height = BADGE_HEIGHT / scale;
  for (const hub of hubs) {
    const width = ((String(hub.count).length + 1) * DIGIT_WIDTH + 2 * SIDE_PADDING) / scale;
    const rim = boxOf(hub, FOLD_INSET);
    const xs = [rim.left, rim.right - width, hub.x - width / 2, hub.x - width, hub.x];
    const choices = [rim.top - height, rim.bottom].flatMap((top) => xs.map((left) => ({ bottom: top + height, left, right: left + width, top })));
    const badge = choices.find(clear);
    if (badge) {
      badges.set(hub.id, badge);
      occupied.push(grow(badge, BADGE_GAP / scale));
    }
  }

  return badges;
}

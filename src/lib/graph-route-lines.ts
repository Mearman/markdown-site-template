import type { Grid } from './graph-route-grid';
import { isOnBoxPortRay, NO_SUBGRAPHS, regionCodes } from './graph-route-subgraph';
import type { SubgraphLayout } from './graph-route-subgraph';
import { segmentHitsRect, segmentsCross } from './routing';
import type { Point, Rect } from './routing';

/* Pure 4-family isotropic octilinear grid math, distance primitives, and CSR grid construction. */

const INV_SQRT2 = Math.SQRT1_2;
const SQRT2 = Math.SQRT2;
const FAM_H = 0;
const FAM_DP = 1;
const FAM_V = 2;
const FAM_DM = 3;
const GRID_PITCH_PX = 14;
const NODE_CLEARANCE_PX = 10;
const NODE_CLEARANCE_U = NODE_CLEARANCE_PX / GRID_PITCH_PX;
const CLEARANCE_PAD = 1e-5;
const HALO_CELL_PAD_U = 1;
const DIR_EAST = 0;
const DIR_SOUTH = 2;
const DIR_WEST = 4;
const DIR_NORTH = 6;
const LINE_COUNT_HALF = 4;
const EXTRA_PAIR_STRIDE = 2;
const MULTI_BOX = -EXTRA_PAIR_STRIDE;
const NONE = -1;
const EPS = 1e-6;

/** Counts and integer offset bounds for each of the four octilinear line families. */
export interface FamilyBounds {
  readonly hCount: number;
  readonly dpMin: number;
  readonly dpCount: number;
  readonly vCount: number;
  readonly dmMin: number;
  readonly dmCount: number;
  readonly total: number;
}

/** Axis-aligned segment endpoints in normalized coordinates. */
export interface LineSegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Bounding frame dimensions passed to `buildGridFromBoxes`. */
export interface GridFrame {
  readonly cols: number;
  readonly left: number;
  readonly rows: number;
  readonly top: number;
}

interface LineBucketEntry {
  readonly vertex: number;
  readonly s: number;
}

/**
 * Computes line index bounds across the four octilinear families over `[0, cols - 1] x [0, rows - 1]`.
 * @param cols - Orthogonal column count.
 * @param rows - Orthogonal row count.
 * @returns Line counts and offsets for each family.
 */
export function familyCounts(cols: number, rows: number): FamilyBounds {
  const dpMin = Math.ceil(-(rows - 1) * INV_SQRT2);
  const dpMax = Math.floor((cols - 1) * INV_SQRT2);
  const dpCount = Math.max(0, dpMax - dpMin + 1);
  const dmMin = 0;
  const dmMax = Math.floor((cols + rows - 2) * INV_SQRT2);
  const dmCount = Math.max(0, dmMax - dmMin + 1);

  return { dmCount, dmMin, dpCount, dpMin, hCount: rows, total: rows + dpCount + cols + dmCount, vCount: cols };
}

/**
 * Maps `(family, offset)` to its dense flat line index in `[0, bounds.total)`.
 * @param bounds - Family bounds from `familyCounts`.
 * @param family - Line family (`0=H, 1=D+, 2=V, 3=D-`).
 * @param offset - Integer offset within the family.
 * @returns Flat line index.
 */
export function lineIndexOf(bounds: FamilyBounds, family: number, offset: number): number {
  if (family === FAM_H) {
    return offset;
  }
  if (family === FAM_DP) {
    return bounds.hCount + (offset - bounds.dpMin);
  }
  if (family === FAM_V) {
    return bounds.hCount + bounds.dpCount + offset;
  }

  return bounds.hCount + bounds.dpCount + bounds.vCount + (offset - bounds.dmMin);
}

/**
 * Normalized X coordinate at arc-length parameter `s` along `(family, offset)`.
 * @param family - Line family (`0=H, 1=D+, 2=V, 3=D-`).
 * @param offset - Integer offset within the family.
 * @param s - Arc-length coordinate along the line.
 * @returns Normalized X coordinate.
 */
export function pointXOf(family: number, offset: number, s: number): number {
  if (family === FAM_H) {
    return s;
  }
  if (family === FAM_DP) {
    return (s + offset) * INV_SQRT2;
  }
  if (family === FAM_V) {
    return offset;
  }

  return (offset - s) * INV_SQRT2;
}

/**
 * Normalized Y coordinate at arc-length parameter `s` along `(family, offset)`.
 * @param family - Line family (`0=H, 1=D+, 2=V, 3=D-`).
 * @param offset - Integer offset within the family.
 * @param s - Arc-length coordinate along the line.
 * @returns Normalized Y coordinate.
 */
export function pointYOf(family: number, offset: number, s: number): number {
  if (family === FAM_H) {
    return offset;
  }
  if (family === FAM_DP) {
    return (s - offset) * INV_SQRT2;
  }
  if (family === FAM_V) {
    return s;
  }

  return (offset + s) * INV_SQRT2;
}

/**
 * Arc-length parameter `s` along `family1` at its intersection with `(family2, offset2)`.
 * @param family1 - First line's family (`0=H, 1=D+, 2=V, 3=D-`).
 * @param offset1 - First line's integer offset.
 * @param family2 - Second line's family (different from `family1`).
 * @param offset2 - Second line's integer offset.
 * @returns Parameter `s` on the first line at the intersection point.
 */
export function intersectionS(family1: number, offset1: number, family2: number, offset2: number): number {
  if (family1 === FAM_H) {
    if (family2 === FAM_V) {
      return offset2;
    }

    return family2 === FAM_DP ? offset1 + offset2 * SQRT2 : offset2 * SQRT2 - offset1;
  }
  if (family1 === FAM_DP) {
    if (family2 === FAM_DM) {
      return offset2;
    }

    return family2 === FAM_H ? offset1 + offset2 * SQRT2 : offset2 * SQRT2 - offset1;
  }
  if (family1 === FAM_V) {
    if (family2 === FAM_H) {
      return offset2;
    }

    return family2 === FAM_DP ? offset1 - offset2 * SQRT2 : offset2 * SQRT2 - offset1;
  }
  if (family2 === FAM_DP) {
    return -offset2;
  }

  return family2 === FAM_H ? offset2 * SQRT2 - offset1 : offset1 - offset2 * SQRT2;
}

/**
 * Exact Euclidean distance from `(x, y)` to rectangle `box` (0 when inside or on boundary).
 * @param point - Query point.
 * @param box - Axis-aligned rectangle.
 * @returns Euclidean distance.
 */
export function pointToBoxDistance(point: Point, box: Rect): number {
  const dx = Math.max(0, box.left - point.x, point.x - box.right);
  const dy = Math.max(0, box.top - point.y, point.y - box.bottom);

  return Math.hypot(dx, dy);
}

/**
 * Exact Euclidean distance from a point to a closed line segment.
 * @param point - Query point.
 * @param seg - Segment endpoints.
 * @returns Euclidean distance.
 */
export function pointToSegmentDistance(point: Point, seg: LineSegment): number {
  const dx = seg.x1 - seg.x0;
  const dy = seg.y1 - seg.y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(point.x - seg.x0, point.y - seg.y0);
  }
  const t = Math.min(1, Math.max(0, ((point.x - seg.x0) * dx + (point.y - seg.y0) * dy) / lenSq));

  return Math.hypot(point.x - (seg.x0 + t * dx), point.y - (seg.y0 + t * dy));
}

/**
 * Exact Euclidean distance from closed segment `seg` to closed rectangle `box` (0 if intersecting).
 * @param seg - Segment endpoints.
 * @param box - Axis-aligned rectangle.
 * @returns Euclidean distance.
 */
export function segmentToBoxDistance(seg: LineSegment, box: Rect): number {
  const p0: Point = { x: seg.x0, y: seg.y0 };
  const p1: Point = { x: seg.x1, y: seg.y1 };
  if (pointToBoxDistance(p0, box) === 0 || pointToBoxDistance(p1, box) === 0 || segmentHitsRect(p0, p1, box)) {
    return 0;
  }

  return Math.min(
    pointToBoxDistance(p0, box),
    pointToBoxDistance(p1, box),
    pointToSegmentDistance({ x: box.left, y: box.top }, seg),
    pointToSegmentDistance({ x: box.right, y: box.top }, seg),
    pointToSegmentDistance({ x: box.right, y: box.bottom }, seg),
    pointToSegmentDistance({ x: box.left, y: box.bottom }, seg),
  );
}

/**
 * Minimum Euclidean distance between two segments known not to cross inside (0 if crossing or touching).
 * @param a - First segment.
 * @param b - Second segment.
 * @returns Minimum distance.
 */
export function segmentsMinDistance(a: LineSegment, b: LineSegment): number {
  const a0: Point = { x: a.x0, y: a.y0 };
  const a1: Point = { x: a.x1, y: a.y1 };
  const b0: Point = { x: b.x0, y: b.y0 };
  const b1: Point = { x: b.x1, y: b.y1 };
  if (segmentsCross(a0, a1, b0, b1)) {
    return 0;
  }

  return Math.min(pointToSegmentDistance(a0, b), pointToSegmentDistance(a1, b), pointToSegmentDistance(b0, a), pointToSegmentDistance(b1, a));
}

/**
 * Squared Euclidean distance from point `(px, py)` to closed segment `seg`.
 * @param px - Point X coordinate.
 * @param py - Point Y coordinate.
 * @param seg - Closed line segment endpoints.
 * @returns Squared distance.
 */
export function pointToSegDistSq(px: number, py: number, seg: LineSegment): number {
  const dx = seg.x1 - seg.x0;
  const dy = seg.y1 - seg.y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ox = px - seg.x0;
    const oy = py - seg.y0;

    return ox * ox + oy * oy;
  }
  const t = Math.min(1, Math.max(0, ((px - seg.x0) * dx + (py - seg.y0) * dy) / lenSq));
  const rx = px - (seg.x0 + t * dx);
  const ry = py - (seg.y0 + t * dy);

  return rx * rx + ry * ry;
}

function isStrictlyInsideBox(x: number, y: number, boxes: readonly Rect[]): boolean {
  for (const box of boxes) {
    if (x > box.left + EPS && x < box.right - EPS && y > box.top + EPS && y < box.bottom - EPS) {
      return true;
    }
  }

  return false;
}

function isPortOnOtherBox(x: number, y: number, boxes: readonly (Rect | undefined)[], selfIndex: number): boolean {
  for (let index = 0; index < boxes.length; index += 1) {
    if (index === selfIndex) {
      continue;
    }
    const box = boxes[index];
    if (box && x >= box.left - EPS && x <= box.right + EPS && y >= box.top - EPS && y <= box.bottom + EPS) {
      return true;
    }
  }

  return false;
}

function segmentExemptForBox(family: number, u: number, w: number, refs: { readonly boxIndex: number; readonly owner: Int32Array; readonly outward: Int8Array }): boolean {
  if (refs.owner[u] === refs.boxIndex) {
    const out = refs.outward[u] ?? NONE;

    return (out & FAM_DM) === family && out < LINE_COUNT_HALF;
  }
  if (refs.owner[w] === refs.boxIndex) {
    const out = refs.outward[w] ?? NONE;

    return (out & FAM_DM) === family && out >= LINE_COUNT_HALF;
  }

  return false;
}

interface SegmentClass {
  readonly blocked: boolean;
  readonly portA: number;
  readonly portB: number;
  readonly regionA: number;
  readonly regionB: number;
}

const BLOCKED_SEGMENT: SegmentClass = { blocked: true, portA: NONE, portB: NONE, regionA: NONE, regionB: NONE };

/* What classifying a segment looks at: the boxes (nodes first, then headers), which nodes are merged onto a subgraph, the subgraphs, and the owners of the vertices. */
interface ClassifyContext {
  readonly boxes: readonly Rect[];
  readonly nearby: readonly number[];
  readonly nodeCount: number;
  readonly outward: Int8Array;
  readonly owner: Int32Array;
  readonly layout: SubgraphLayout & { readonly nodeBoxes: readonly Rect[]; readonly parents: readonly number[] };
}

/* A resumed search still needs the grid. Project each obstacle onto the
   normal of the line once, before testing any of its segments. Keep the
   original indices for ports, headers and nested subgraph memberships.
   The diagonal of the clearance square bounds its projection in all
   four directions. Exact clearance is still decided per segment. */
function nearLine(box: Rect, family: number, offset: number): boolean {
  const pad = (NODE_CLEARANCE_U + CLEARANCE_PAD) * SQRT2 + EPS;
  if (family === FAM_H) {
    return offset >= box.top - pad && offset <= box.bottom + pad;
  }
  if (family === FAM_V) {
    return offset >= box.left - pad && offset <= box.right + pad;
  }
  const low = family === FAM_DP ? box.left - box.bottom : box.left + box.top;
  const high = family === FAM_DP ? box.right - box.top : box.right + box.bottom;

  return offset >= low * INV_SQRT2 - pad && offset <= high * INV_SQRT2 + pad;
}

function classifySegmentPos(
  context: ClassifyContext,
  lineInfo: { readonly family: number; readonly u: number; readonly w: number; readonly seg: LineSegment; readonly s0: number; readonly s1: number },
): SegmentClass {
  const { boxes, layout, nodeCount, outward, owner } = context;
  const { family, s0, s1, seg, u, w } = lineInfo;
  const p0: Point = { x: seg.x0, y: seg.y0 };
  const p1: Point = { x: seg.x1, y: seg.y1 };
  let portA = NONE;
  let portB = NONE;
  for (const bi of context.nearby) {
    const box = boxes[bi];
    if (!box || layout.merged[bi] === true) {
      continue;
    }
    if (bi < nodeCount && (owner[u] === bi || owner[w] === bi)) {
      if (!segmentExemptForBox(family, u, w, { boxIndex: bi, outward, owner })) {
        return BLOCKED_SEGMENT;
      }
      if (portA === NONE || portA === bi) {
        portA = bi;
      } else if (portB === NONE || portB === bi) {
        portB = bi;
      } else {
        return BLOCKED_SEGMENT;
      }
      continue;
    }
    const grown: Rect = {
      bottom: box.bottom + NODE_CLEARANCE_U + CLEARANCE_PAD,
      left: box.left - NODE_CLEARANCE_U - CLEARANCE_PAD,
      right: box.right + NODE_CLEARANCE_U + CLEARANCE_PAD,
      top: box.top - NODE_CLEARANCE_U - CLEARANCE_PAD,
    };
    if (!segmentHitsRect(p0, p1, grown)) {
      continue;
    }
    if (bi >= nodeCount || segmentHitsRect(p0, p1, box) || !isOnBoxPortRay({ family, s0, s1, ...seg }, box)) {
      return BLOCKED_SEGMENT;
    }
    if (portA === NONE || portA === bi) {
      portA = bi;
    } else if (portB === NONE || portB === bi) {
      portB = bi;
    } else {
      return BLOCKED_SEGMENT;
    }
  }
  const [regionA = NONE, regionB = NONE, overflow] = layout.regions.length === 0 ? [] : regionCodes({ a: p0, b: p1, family, s0, s1 }, layout);

  return overflow === undefined ? { blocked: false, portA, portB, regionA, regionB } : BLOCKED_SEGMENT;
}

function buildHaloCells(boxes: readonly (Rect | undefined)[], cols: number, rows: number): Int16Array {
  const cells = new Int16Array(cols * rows).fill(NONE);
  for (const [bi, box] of boxes.entries()) {
    if (box === undefined) {
      continue;
    }
    const xStart = Math.max(0, Math.floor(box.left) - HALO_CELL_PAD_U);
    const xEnd = Math.min(cols - 1, Math.floor(box.right) + HALO_CELL_PAD_U);
    const yStart = Math.max(0, Math.floor(box.top) - HALO_CELL_PAD_U);
    const yEnd = Math.min(rows - 1, Math.floor(box.bottom) + HALO_CELL_PAD_U);
    for (let cy = yStart; cy <= yEnd; cy += 1) {
      const rowOffset = cy * cols;
      for (let cx = xStart; cx <= xEnd; cx += 1) {
        const cur = cells[rowOffset + cx] ?? NONE;
        cells[rowOffset + cx] = cur === NONE ? bi : MULTI_BOX;
      }
    }
  }

  return cells;
}

function createLineMetadata(bounds: FamilyBounds): { readonly lineFamily: Uint8Array; readonly lineOffset: Int32Array } {
  const lineFamily = new Uint8Array(bounds.total);
  const lineOffset = new Int32Array(bounds.total);
  for (let m = 0; m < bounds.hCount; m += 1) {
    const line = lineIndexOf(bounds, FAM_H, m);
    lineFamily[line] = FAM_H;
    lineOffset[line] = m;
  }
  for (let n = bounds.dpMin; n < bounds.dpMin + bounds.dpCount; n += 1) {
    const line = lineIndexOf(bounds, FAM_DP, n);
    lineFamily[line] = FAM_DP;
    lineOffset[line] = n;
  }
  for (let k = 0; k < bounds.vCount; k += 1) {
    const line = lineIndexOf(bounds, FAM_V, k);
    lineFamily[line] = FAM_V;
    lineOffset[line] = k;
  }
  for (let r = bounds.dmMin; r < bounds.dmMin + bounds.dmCount; r += 1) {
    const line = lineIndexOf(bounds, FAM_DM, r);
    lineFamily[line] = FAM_DM;
    lineOffset[line] = r;
  }

  return { lineFamily, lineOffset };
}

class GridBuilder {
  readonly boxes: readonly Rect[];

  readonly blockers: readonly (Rect | undefined)[];

  readonly nodeCount: number;

  readonly ringList: number[] = [];

  readonly merged: readonly boolean[];

  readonly solid: readonly Rect[];

  readonly bounds: FamilyBounds;

  readonly cols: number;

  readonly rows: number;

  readonly vxList: number[] = [];

  readonly vyList: number[] = [];

  readonly ownerList: number[] = [];

  readonly outList: number[] = [];

  readonly vLineAList: number[] = [];

  readonly vLineBList: number[] = [];

  readonly extraMap = new Map<number, number[]>();

  readonly buckets: LineBucketEntry[][];

  readonly diag0Map = new Map<number, number>();

  readonly topEdgeMap = new Map<number, number>();

  readonly leftEdgeMap = new Map<number, number>();

  constructor(boxes: readonly Rect[], nodeCount: number, merged: readonly boolean[], size: { readonly cols: number; readonly rows: number }) {
    const { cols, rows } = size;
    this.boxes = boxes;
    this.nodeCount = nodeCount;
    this.merged = merged;
    this.blockers = boxes.map((box, at) => (merged[at] === true ? undefined : box));
    this.solid = boxes.filter((_, at) => merged[at] !== true);
    this.cols = cols;
    this.rows = rows;
    this.bounds = familyCounts(cols, rows);
    this.buckets = Array.from({ length: this.bounds.total }, () => []);
  }

  addBaseVertex(coords: readonly [number, number], lines: readonly [number, number], sVals: readonly [number, number]): number {
    const vertex = this.vxList.length;
    this.vxList.push(coords[0]);
    this.vyList.push(coords[1]);
    this.ownerList.push(NONE);
    this.ringList.push(0);
    this.outList.push(NONE);
    this.vLineAList.push(lines[0]);
    this.vLineBList.push(lines[1]);
    this.buckets[lines[0]]?.push({ s: sVals[0], vertex });
    if (lines[1] !== NONE) {
      this.buckets[lines[1]]?.push({ s: sVals[1], vertex });
    }

    return vertex;
  }

  appendExtraLine(vertex: number, line: number, sVal: number): void {
    this.buckets[line]?.push({ s: sVal, vertex });
    const existing = this.extraMap.get(vertex);
    if (existing) {
      existing.push(line, NONE);
    } else {
      this.extraMap.set(vertex, [line, NONE]);
    }
  }

  generateOrthDiagVertices(): void {
    const { bounds, cols, rows } = this;
    const maxX = cols - 1 + EPS;
    for (let m = 0; m < rows; m += 1) {
      const lineH = lineIndexOf(bounds, FAM_H, m);
      for (let n = bounds.dpMin; n < bounds.dpMin + bounds.dpCount; n += 1) {
        const rawX = m + n * SQRT2;
        if (rawX < -EPS || rawX > maxX || isStrictlyInsideBox(rawX, m, this.solid)) {
          continue;
        }
        const x = n === 0 ? m : Math.min(cols - 1, Math.max(0, rawX));
        const vertex = this.addBaseVertex([x, m], [lineH, lineIndexOf(bounds, FAM_DP, n)], [x, n + m * SQRT2]);
        if (n === 0) {
          this.diag0Map.set(m, vertex);
        }
        if (m === 0 && n >= 0) {
          this.topEdgeMap.set(n, vertex);
          if (n === 0) {
            this.leftEdgeMap.set(0, vertex);
          }
        }
      }
      for (let r = bounds.dmMin; r < bounds.dmMin + bounds.dmCount; r += 1) {
        const rawX = r * SQRT2 - m;
        if (rawX < -EPS || rawX > maxX || isStrictlyInsideBox(rawX, m, this.solid)) {
          continue;
        }
        const lineDM = lineIndexOf(bounds, FAM_DM, r);
        if (m === 0) {
          const existing = this.topEdgeMap.get(r);
          if (existing !== undefined) {
            this.appendExtraLine(existing, lineDM, -r);
          }
        } else {
          const x = Math.min(cols - 1, Math.max(0, rawX));
          this.addBaseVertex([x, m], [lineH, lineDM], [x, m * SQRT2 - r]);
        }
      }
    }
  }

  generateVertDiagVertices(): void {
    const { bounds, cols, rows } = this;
    const maxY = rows - 1 + EPS;
    for (let k = 0; k < cols; k += 1) {
      const lineV = lineIndexOf(bounds, FAM_V, k);
      for (let n = bounds.dpMin; n < bounds.dpMin + bounds.dpCount; n += 1) {
        const rawY = k - n * SQRT2;
        if (rawY < -EPS || rawY > maxY || isStrictlyInsideBox(k, rawY, this.solid)) {
          continue;
        }
        const lineDP = lineIndexOf(bounds, FAM_DP, n);
        if (n === 0) {
          const existing = this.diag0Map.get(k);
          if (existing !== undefined) {
            this.appendExtraLine(existing, lineV, k);
          }
        } else {
          const y = Math.min(rows - 1, Math.max(0, rawY));
          const vertex = this.addBaseVertex([k, y], [lineV, lineDP], [y, k * SQRT2 - n]);
          if (k === 0 && n < 0) {
            this.leftEdgeMap.set(-n, vertex);
          }
        }
      }
      for (let r = bounds.dmMin; r < bounds.dmMin + bounds.dmCount; r += 1) {
        if (k === 0 && r === 0) {
          continue;
        }
        const rawY = r * SQRT2 - k;
        if (rawY < -EPS || rawY > maxY || isStrictlyInsideBox(k, rawY, this.solid)) {
          continue;
        }
        const lineDM = lineIndexOf(bounds, FAM_DM, r);
        if (k === 0) {
          const existing = this.leftEdgeMap.get(r);
          if (existing !== undefined) {
            this.appendExtraLine(existing, lineDM, r);
          }
        } else {
          const y = Math.min(rows - 1, Math.max(0, rawY));
          this.addBaseVertex([k, y], [lineV, lineDM], [y, r - k * SQRT2]);
        }
      }
    }
  }

  registerPort(
    boxIndex: number,
    spec: { readonly x: number; readonly y: number; readonly outDir: number; readonly family: number; readonly offset: number; readonly sVal: number },
  ): number {
    if (isPortOnOtherBox(spec.x, spec.y, this.blockers, boxIndex)) {
      return NONE;
    }
    const line = lineIndexOf(this.bounds, spec.family, spec.offset);
    if (spec.x === spec.y) {
      const existing = this.diag0Map.get(spec.x);
      if (existing !== undefined) {
        this.ownerList[existing] = boxIndex;
        this.ringList[existing] = this.merged[boxIndex] === true ? 1 : 0;
        this.outList[existing] = spec.outDir;
        this.vLineAList[existing] = line;
        this.vLineBList[existing] = NONE;
        this.extraMap.delete(existing);

        return existing;
      }
    }
    const vertex = this.vxList.length;
    this.vxList.push(spec.x);
    this.vyList.push(spec.y);
    this.ownerList.push(boxIndex);
    this.ringList.push(this.merged[boxIndex] === true ? 1 : 0);
    this.outList.push(spec.outDir);
    this.vLineAList.push(line);
    this.vLineBList.push(NONE);
    this.buckets[line]?.push({ s: spec.sVal, vertex });

    return vertex;
  }

  generateBoxPorts(): readonly (readonly number[])[] {
    const ports: number[][] = Array.from({ length: this.nodeCount }, () => []);
    const candidates: { readonly boxIndex: number; readonly x: number; readonly y: number; readonly outDir: number; readonly family: number; readonly offset: number; readonly sVal: number }[] = [];
    for (let boxIndex = 0; boxIndex < this.nodeCount; boxIndex += 1) {
      const box = this.boxes[boxIndex];
      if (!box) {
        continue;
      }
      for (let py = box.top + 1; py < box.bottom; py += 1) {
        candidates.push({ boxIndex, family: FAM_H, offset: py, outDir: DIR_EAST, sVal: box.right, x: box.right, y: py });
        candidates.push({ boxIndex, family: FAM_H, offset: py, outDir: DIR_WEST, sVal: box.left, x: box.left, y: py });
      }
      for (let px = box.left + 1; px < box.right; px += 1) {
        candidates.push({ boxIndex, family: FAM_V, offset: px, outDir: DIR_SOUTH, sVal: box.bottom, x: px, y: box.bottom });
        candidates.push({ boxIndex, family: FAM_V, offset: px, outDir: DIR_NORTH, sVal: box.top, x: px, y: box.top });
      }
    }
    candidates.sort((a, b) => a.y - b.y || a.x - b.x || a.outDir - b.outDir);
    for (const cand of candidates) {
      const v = this.registerPort(cand.boxIndex, cand);
      if (v !== NONE) {
        ports[cand.boxIndex]?.push(v);
      }
    }

    return ports;
  }
}

function populateCsrLine(
  builder: GridBuilder,
  line: number,
  csr: { readonly start: number; readonly lineVerts: Int32Array; readonly lineS: Float64Array; readonly vLineA: Int32Array; readonly vLineB: Int32Array; readonly vPosA: Int32Array; readonly vPosB: Int32Array },
): void {
  const { lineS, lineVerts, start, vLineA, vLineB, vPosA, vPosB } = csr;
  const list = builder.buckets[line] ?? [];
  for (let offset = 0; offset < list.length; offset += 1) {
    const entry = list[offset];
    if (!entry) {
      continue;
    }
    const pos = start + offset;
    lineVerts[pos] = entry.vertex;
    lineS[pos] = entry.s;
    if (vLineA[entry.vertex] === line) {
      vPosA[entry.vertex] = pos;
    } else if (vLineB[entry.vertex] === line) {
      vPosB[entry.vertex] = pos;
    } else {
      for (let ei = 0, extra = builder.extraMap.get(entry.vertex) ?? []; ei < extra.length; ei += EXTRA_PAIR_STRIDE) {
        if (extra[ei] === line) {
          extra[ei + 1] = pos;
        }
      }
    }
  }
}

/**
 * Builds the CSR 4-family octilinear grid structure from normalized node boxes and frame dimensions.
 * @param nodeBoxes - Node box rectangles in normalized grid coordinates.
 * @param frame - Frame dimensions and world offset (`left`, `top`, `cols`, `rows`).
 * @param layout - The subgraphs on the grid.
 * @returns Fully initialized `Grid` structure.
 */
export function buildGridFromBoxes(nodeBoxes: readonly Rect[], frame: GridFrame, layout: SubgraphLayout = NO_SUBGRAPHS): Grid {
  const { cols, left, rows, top } = frame;
  const boxes = [...nodeBoxes, ...layout.headers];
  const builder = new GridBuilder(boxes, nodeBoxes.length, layout.merged, { cols, rows });
  const { bounds, buckets } = builder;
  builder.generateOrthDiagVertices();
  builder.generateVertDiagVertices();
  const ports = builder.generateBoxPorts();
  const { lineFamily, lineOffset } = createLineMetadata(bounds);
  const vertexCount = builder.vxList.length;
  const vx = Float64Array.from(builder.vxList);
  const vy = Float64Array.from(builder.vyList);
  const owner = Int32Array.from(builder.ownerList);
  const ring = Uint8Array.from(builder.ringList);
  const outward = Int8Array.from(builder.outList);
  const vLineA = Int32Array.from(builder.vLineAList);
  const vLineB = Int32Array.from(builder.vLineBList);
  const vPosA = new Int32Array(vertexCount).fill(NONE);
  const vPosB = new Int32Array(vertexCount).fill(NONE);
  const hasExtra = new Uint8Array(vertexCount);
  const lineStart = new Int32Array(bounds.total + 1);
  let csrTotal = 0;
  for (let line = 0; line < bounds.total; line += 1) {
    lineStart[line] = csrTotal;
    const list = buckets[line];
    if (list) {
      list.sort((a, b) => a.s - b.s);
      csrTotal += list.length;
    }
  }
  lineStart[bounds.total] = csrTotal;
  const lineVerts = new Int32Array(csrTotal);
  const lineS = new Float64Array(csrTotal);
  for (let line = 0; line < bounds.total; line += 1) {
    populateCsrLine(builder, line, { lineS, lineVerts, start: lineStart[line] ?? 0, vLineA, vLineB, vPosA, vPosB });
  }
  const extraLines = new Map<number, readonly number[]>();
  for (const [vertex, pairs] of builder.extraMap) {
    if (pairs.length > 0) {
      hasExtra[vertex] = 1;
      extraLines.set(vertex, pairs);
    }
  }
  const segBlocked = new Uint8Array(csrTotal);
  const segPortBoxA = new Int32Array(csrTotal).fill(NONE);
  const segPortBoxB = new Int32Array(csrTotal).fill(NONE);
  const segRegionA = new Int32Array(csrTotal).fill(NONE);
  const segRegionB = new Int32Array(csrTotal).fill(NONE);
  const parents = layout.regions.map((region) => region.parent);
  for (let line = 0; line < bounds.total; line += 1) {
    const start = lineStart[line] ?? 0;
    const end = lineStart[line + 1] ?? start;
    const family = lineFamily[line] ?? FAM_H;
    const offset = lineOffset[line] ?? 0;
    const nearby = boxes.flatMap((box, bi) => nearLine(box, family, offset) ? [bi] : []);
    const regions = layout.regions.filter(({ box }) => nearLine(box, family, offset));
    const context: ClassifyContext = { boxes, layout: { ...layout, nodeBoxes, parents, regions }, nearby, nodeCount: nodeBoxes.length, outward, owner };
    for (let pos = start; pos + 1 < end; pos += 1) {
      const u = lineVerts[pos] ?? 0;
      const w = lineVerts[pos + 1] ?? 0;
      const seg = { x0: vx[u] ?? 0, x1: vx[w] ?? 0, y0: vy[u] ?? 0, y1: vy[w] ?? 0 };
      const res = classifySegmentPos(context, { family, s0: lineS[pos] ?? 0, s1: lineS[pos + 1] ?? 0, seg, u, w });
      if (res.blocked) {
        segBlocked[pos] = 1;
      } else {
        segPortBoxA[pos] = res.portA;
        segPortBoxB[pos] = res.portB;
        segRegionA[pos] = res.regionA;
        segRegionB[pos] = res.regionB;
      }
    }
  }

  return {
    bounds,
    boxes,
    cols,
    extraLines,
    haloCell: buildHaloCells(boxes.map((box, at) => (layout.merged[at] === true ? undefined : box)), cols, rows),
    hasExtra,
    hasSubgraphs: layout.regions.length > 0,
    left,
    lineCount: bounds.total,
    lineFamily,
    lineOffset,
    lineS,
    lineStart,
    lineVerts,
    nodeAncestors: layout.nodeAncestors,
    nodeCount: nodeBoxes.length,
    nodeSubgraph: Int32Array.from(layout.nodeSubgraph),
    outward,
    owner,
    ports,
    ring,
    rows,
    segBlocked,
    segPortBoxA,
    segPortBoxB,
    segRegionA,
    segRegionB,
    sgNode: Int32Array.from(layout.regions.map((region) => region.node)),
    subgraphParents: Int32Array.from(parents),
    top,
    vLineA,
    vLineB,
    vPosA,
    vPosB,
    vertexCount,
    vx,
    vy,
  };
}

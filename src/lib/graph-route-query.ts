import type { Grid } from './graph-route-grid';
import { intersectionS, pointXOf, pointYOf, segmentsMinDistance } from './graph-route-lines';
import type { FamilyBounds } from './graph-route-lines';

/* Non-hot conflict and partner-route enumeration over merged 4-family octilinear route runs. */

const FAM_H = 0;
const FAM_DP = 1;
const FAM_V = 2;
const LINES = 4;
const INV_SQRT2 = Math.SQRT1_2;
const SQRT2 = Math.SQRT2;
const GRID_PITCH_PX = 14;
const TRACK_CLEARANCE_PX = 9;
const TRACK_CLEARANCE_U = TRACK_CLEARANCE_PX / GRID_PITCH_PX;
const CROSS_REACH_U = TRACK_CLEARANCE_U * SQRT2;
const EPS = 1e-6;

/** Stored straight route interval on a grid line inside `Occupancy`. */
export interface OccupiedSeg {
  readonly sLo: number;
  readonly sHi: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly id: number;
}

/** Merged collinear run along one grid line in a vertex sequence. */
export interface LineRun {
  readonly line: number;
  readonly s0: number;
  readonly s1: number;
  readonly startIdx: number;
  readonly endIdx: number;
}

/** Snapshot of occupancy arrays passed to non-hot query routines. */
export interface QueryStore {
  readonly grid: Grid;
  readonly lineCounts: Int32Array;
  readonly segmentsByLine: readonly (readonly OccupiedSeg[])[];
}

/** Line run span passed to conflict route collection. */
export interface ConflictRunSpec {
  readonly line: number;
  readonly s0: number;
  readonly s1: number;
}

/** Filter parameters for partner route enumeration. */
export interface PartnerOptions {
  readonly selfIndex: number;
  readonly reach: number;
  readonly crossOnly: boolean;
}

function familyStartAndBounds(bounds: FamilyBounds, family: number): readonly [number, number, number] {
  if (family === FAM_H) {
    return [0, 0, bounds.hCount - 1];
  }
  if (family === FAM_DP) {
    return [bounds.hCount, bounds.dpMin, bounds.dpMin + bounds.dpCount - 1];
  }
  if (family === FAM_V) {
    return [bounds.hCount + bounds.dpCount, 0, bounds.vCount - 1];
  }

  return [bounds.hCount + bounds.dpCount + bounds.vCount, bounds.dmMin, bounds.dmMin + bounds.dmCount - 1];
}

function offsetBoundsForWindow(
  family: number,
  offset: number,
  otherFamily: number,
  win: { readonly sMin: number; readonly sMax: number; readonly bounds: FamilyBounds },
): readonly [number, number] {
  const { bounds, sMax, sMin } = win;
  let lo: number;
  let hi: number;
  if (family === FAM_H) {
    lo = otherFamily === FAM_DP ? (sMin - offset) * INV_SQRT2 : otherFamily === FAM_V ? sMin : (sMin + offset) * INV_SQRT2;
    hi = otherFamily === FAM_DP ? (sMax - offset) * INV_SQRT2 : otherFamily === FAM_V ? sMax : (sMax + offset) * INV_SQRT2;
  } else if (family === FAM_DP) {
    lo = otherFamily === FAM_H ? (sMin - offset) * INV_SQRT2 : otherFamily === FAM_V ? (sMin + offset) * INV_SQRT2 : sMin;
    hi = otherFamily === FAM_H ? (sMax - offset) * INV_SQRT2 : otherFamily === FAM_V ? (sMax + offset) * INV_SQRT2 : sMax;
  } else if (family === FAM_V) {
    lo = otherFamily === FAM_H ? sMin : otherFamily === FAM_DP ? (offset - sMax) * INV_SQRT2 : (sMin + offset) * INV_SQRT2;
    hi = otherFamily === FAM_H ? sMax : otherFamily === FAM_DP ? (offset - sMin) * INV_SQRT2 : (sMax + offset) * INV_SQRT2;
  } else {
    lo = otherFamily === FAM_H ? (sMin + offset) * INV_SQRT2 : otherFamily === FAM_DP ? -sMax : (offset - sMax) * INV_SQRT2;
    hi = otherFamily === FAM_H ? (sMax + offset) * INV_SQRT2 : otherFamily === FAM_DP ? -sMin : (offset - sMin) * INV_SQRT2;
  }
  const [, minOff, maxOff] = familyStartAndBounds(bounds, otherFamily);

  return [Math.max(minOff, Math.ceil(lo - EPS)), Math.min(maxOff, Math.floor(hi + EPS))];
}

function collectRunConflictFamily(
  store: QueryStore,
  query: { readonly seg: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }; readonly family: number; readonly offset: number; readonly otherFamily: number; readonly sLo: number; readonly sHi: number },
  routes: Set<number>,
): void {
  const { bounds } = store.grid;
  const win = { bounds, sMax: query.sHi + CROSS_REACH_U, sMin: query.sLo - CROSS_REACH_U };
  const [offMin, offMax] = offsetBoundsForWindow(query.family, query.offset, query.otherFamily, win);
  const [baseLine, minOff] = familyStartAndBounds(bounds, query.otherFamily);
  for (let off = offMin; off <= offMax; off += 1) {
    const otherLine = baseLine + (off - minOff);
    if ((store.lineCounts[otherLine] ?? 0) === 0) {
      continue;
    }
    for (const e of store.segmentsByLine[otherLine] ?? []) {
      if (segmentsMinDistance(query.seg, e) < TRACK_CLEARANCE_U - EPS) {
        routes.add(e.id);
      }
    }
  }
}

/**
 * Collects occupied route IDs conflicting with `run`.
 * @param store - Occupancy storage snapshot.
 * @param run - Straight line run.
 * @param routes - Output set receiving conflicting route IDs.
 */
export function collectRunConflictRoutes(store: QueryStore, run: ConflictRunSpec, routes: Set<number>): void {
  const { grid, segmentsByLine } = store;
  const { line, s0, s1 } = run;
  const sLo = Math.min(s0, s1);
  const sHi = Math.max(s0, s1);
  for (const e of segmentsByLine[line] ?? []) {
    if (sLo < e.sHi + TRACK_CLEARANCE_U - EPS && sHi > e.sLo - TRACK_CLEARANCE_U + EPS) {
      routes.add(e.id);
    }
  }
  const family = grid.lineFamily[line] ?? FAM_H;
  const offset = grid.lineOffset[line] ?? 0;
  const seg = { x0: pointXOf(family, offset, s0), x1: pointXOf(family, offset, s1), y0: pointYOf(family, offset, s0), y1: pointYOf(family, offset, s1) };
  for (let otherFamily = 0; otherFamily < LINES; otherFamily += 1) {
    if (otherFamily !== family) {
      collectRunConflictFamily(store, { family, offset, otherFamily, sHi, sLo, seg }, routes);
    }
  }
}

function collectSameFamilyPartners(
  store: QueryStore,
  span: { readonly family: number; readonly offset: number; readonly sLo: number; readonly sHi: number; readonly reach: number; readonly selfIndex: number },
  partners: Set<number>,
): void {
  const { bounds } = store.grid;
  const [sameBase, sameMin, sameMax] = familyStartAndBounds(bounds, span.family);
  for (let off = Math.max(sameMin, span.offset - 1); off <= Math.min(sameMax, span.offset + 1); off += 1) {
    for (const e of store.segmentsByLine[sameBase + (off - sameMin)] ?? []) {
      if (e.id !== span.selfIndex && e.sLo <= span.sHi + span.reach && e.sHi >= span.sLo - span.reach) {
        partners.add(e.id);
      }
    }
  }
}

function collectRunPartnerFamily(
  store: QueryStore,
  query: { readonly family: number; readonly offset: number; readonly otherFamily: number; readonly sLo: number; readonly sHi: number; readonly selfIndex: number; readonly reach: number; readonly crossOnly: boolean },
  partners: Set<number>,
): void {
  const { bounds } = store.grid;
  const { crossOnly, family, offset, otherFamily, reach, sHi, sLo, selfIndex } = query;
  const [offMin, offMax] = offsetBoundsForWindow(family, offset, otherFamily, { bounds, sMax: sHi + reach, sMin: sLo - reach });
  const [baseLine, minOff] = familyStartAndBounds(bounds, otherFamily);
  for (let off = offMin; off <= offMax; off += 1) {
    const otherLine = baseLine + (off - minOff);
    if ((store.lineCounts[otherLine] ?? 0) === 0) {
      continue;
    }
    const sL = intersectionS(family, offset, otherFamily, off);
    if (crossOnly && (sL < sLo - EPS || sL > sHi + EPS)) {
      continue;
    }
    const sO = intersectionS(otherFamily, off, family, offset);
    for (const e of store.segmentsByLine[otherLine] ?? []) {
      if (e.id !== selfIndex && sO >= e.sLo - reach - EPS && sO <= e.sHi + reach + EPS) {
        partners.add(e.id);
      }
    }
  }
}

/**
 * Returns deduplicated IDs of occupied routes either crossing or nearby the given straight runs.
 * @param store - Occupancy storage snapshot.
 * @param runs - Merged straight runs along lines.
 * @param options - Exclusion ID, search reach, and crossing-only filter.
 * @returns Deduplicated partner route IDs.
 */
export function collectPartnerRoutes(store: QueryStore, runs: readonly LineRun[], options: PartnerOptions): readonly number[] {
  const { crossOnly, reach, selfIndex } = options;
  const { lineFamily, lineOffset } = store.grid;
  const partners = new Set<number>();
  for (const run of runs) {
    const family = lineFamily[run.line] ?? FAM_H;
    const offset = lineOffset[run.line] ?? 0;
    const sLo = Math.min(run.s0, run.s1);
    const sHi = Math.max(run.s0, run.s1);
    if (!crossOnly) {
      collectSameFamilyPartners(store, { family, offset, reach, sHi, sLo, selfIndex }, partners);
    }
    for (let otherFamily = 0; otherFamily < LINES; otherFamily += 1) {
      if (otherFamily !== family) {
        collectRunPartnerFamily(store, { crossOnly, family, offset, otherFamily, reach, sHi, sLo, selfIndex }, partners);
      }
    }
  }

  return [...partners];
}

function collectRunInteriorCrossingsFamily(
  store: QueryStore,
  query: { readonly family: number; readonly offset: number; readonly otherFamily: number; readonly sLo: number; readonly sHi: number },
): number {
  const { bounds } = store.grid;
  const { family, offset, otherFamily, sHi, sLo } = query;
  const [offMin, offMax] = offsetBoundsForWindow(family, offset, otherFamily, { bounds, sMax: sHi, sMin: sLo });
  const [baseLine, minOff] = familyStartAndBounds(bounds, otherFamily);
  let total = 0;
  for (let off = offMin; off <= offMax; off += 1) {
    const otherLine = baseLine + (off - minOff);
    if ((store.lineCounts[otherLine] ?? 0) === 0) {
      continue;
    }
    const sL = intersectionS(family, offset, otherFamily, off);
    if (sL <= sLo + EPS || sL >= sHi - EPS) {
      continue;
    }
    const sO = intersectionS(otherFamily, off, family, offset);
    for (const e of store.segmentsByLine[otherLine] ?? []) {
      if (sO > e.sLo + EPS && sO < e.sHi - EPS) {
        total += 1;
      }
    }
  }

  return total;
}

/**
 * Counts strict interior line crossings along `runs` against currently occupied segments.
 * @param store - Occupancy storage snapshot.
 * @param runs - Merged straight runs along lines.
 * @returns Total strict interior crossing count.
 */
export function collectStrictCrossings(store: QueryStore, runs: readonly LineRun[]): number {
  const { lineFamily, lineOffset } = store.grid;
  let total = 0;
  for (const run of runs) {
    const family = lineFamily[run.line] ?? FAM_H;
    const offset = lineOffset[run.line] ?? 0;
    const sLo = Math.min(run.s0, run.s1);
    const sHi = Math.max(run.s0, run.s1);
    for (let otherFamily = 0; otherFamily < LINES; otherFamily += 1) {
      if (otherFamily !== family) {
        total += collectRunInteriorCrossingsFamily(store, { family, offset, otherFamily, sHi, sLo });
      }
    }
  }

  return total;
}

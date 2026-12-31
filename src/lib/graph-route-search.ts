import { BOTH_DIAGONALS, DIRECTIONS, LINES, NONE } from './graph-route-grid';
import type { Grid, Occupancy } from './graph-route-grid';
import { buildTileLookup, TileMask } from './graph-route-mask';
import { allowedSubgraphs, segmentRegionsOpen, segmentTraversable } from './graph-route-ends';
import type { Ends } from './graph-route-ends';
import { StateQueue } from './graph-route-queue';

/* A* octilinear router search engine and backward crossing lower-bound BFS over CSR 4-family grid lines. */

const GRID_CONSTS = {
  bothDiagonals: BOTH_DIAGONALS,
  directions: DIRECTIONS,
  lineCount: LINES,
  none: NONE,
};

const EPSILON = 1e-9;
const LENGTH_EPSILON = 1e-6;
const TOUCH = 1e-6;
const MIN_BEND_U = 1;
/** What one bend costs, in grid pitches of length: a route with fewer segments wins over a slightly shorter one with more. */
export const BEND_PENALTY = 0.5;
const MIN_PORT_STUB_U = 0.5;
const DIR_BITS = 3;
const DIR_MASK = DIRECTIONS - 1;
const LINE_MASK = LINES - 1;
const EXTRA_PAIR_STRIDE = 2;
const DIAG_EXTRA = Math.SQRT2 - 1;
const BFS_BUCKETS = 16;
const BFS_BUCKET_MASK = 15;
const FAST_POP_BUDGET = 512;
const NO_CAP = 1_000_000;
const FLAG_START_BEND = 1;
const FLAG_END_PORT = 2;
const TURN_DELTAS: readonly number[] = [1, -1];

export interface Cost {
  readonly conflicts: number;
  readonly crossings: number;
  readonly length: number;
  readonly turning: number;
}

export interface Path extends Cost {
  readonly vertices: readonly number[];
}

export interface SearchWeights {
  readonly conflict: number;
  readonly crossing: number;
  readonly history: number;
}

export interface Search {
  readonly counter: { expanded: number };
  readonly force: boolean;
  readonly from: number;
  readonly grid: Grid;
  readonly history: Int32Array;
  readonly limit: number | undefined;
  readonly maxCrossings?: number | undefined;
  readonly maxScore?: number | undefined;
  readonly occupancy: Occupancy;
  readonly scratch: Scratch;
  readonly to: number;
  readonly weights: SearchWeights;
}

/** Per-state search arrays reused across searches on one grid; stamped per search so nothing is cleared between calls. */
export interface Scratch {
  readonly bfsBuckets: readonly Int32Array[];
  readonly bfsDist: Int32Array;
  readonly bfsLen: Int32Array;
  readonly bfsSeen: Int32Array;
  bfsStamp: number;
  readonly conflicts: Float64Array;
  readonly crossings: Int32Array;
  readonly isStart: Int32Array;
  readonly length: Float64Array;
  readonly mask: TileMask;
  readonly prevBend: Int32Array;
  readonly previous: Int32Array;
  readonly queue: StateQueue;
  readonly sBendStart: Float64Array;
  readonly score: Float64Array;
  readonly seen: Int32Array;
  readonly settled: Int32Array;
  stamp: number;
  readonly tileBit: Uint32Array;
  readonly tileWord: Uint8Array;
  readonly turning: Int32Array;
  readonly vertexSettled: Int32Array;
  readonly winding: Int32Array;
  readonly windingHigh: Int32Array;
  readonly windingLow: Int32Array;
}

/** Allocates typed scratch arrays sized to `grid` for reuse across every search call. */
export function makeScratch(grid: Grid): Scratch {
  const { directions } = GRID_CONSTS;
  const { vertexCount } = grid;
  const states = vertexCount * directions;
  const { tileBit, tileWord } = buildTileLookup(grid);

  return {
    bfsBuckets: Array.from({ length: BFS_BUCKETS }, () => new Int32Array(vertexCount)),
    bfsDist: new Int32Array(vertexCount),
    bfsLen: new Int32Array(BFS_BUCKETS),
    bfsSeen: new Int32Array(vertexCount),
    bfsStamp: 0,
    conflicts: new Float64Array(states),
    crossings: new Int32Array(states),
    isStart: new Int32Array(vertexCount),
    length: new Float64Array(states),
    mask: new TileMask(),
    prevBend: new Int32Array(states),
    previous: new Int32Array(states),
    queue: new StateQueue(),
    sBendStart: new Float64Array(states),
    score: new Float64Array(states),
    seen: new Int32Array(states),
    settled: new Int32Array(states),
    stamp: 0,
    tileBit,
    tileWord,
    turning: new Int32Array(states),
    vertexSettled: new Int32Array(vertexCount),
    winding: new Int32Array(states),
    windingHigh: new Int32Array(states),
    windingLow: new Int32Array(states),
  };
}

function portsOf(grid: Grid, node: number): readonly number[] {
  const ports = grid.ports[node];
  if (ports === undefined) {
    throw new Error(`there is no node ${String(node)} on the grid`);
  }

  return ports;
}

function orientSign(area: number): number {
  if (Math.abs(area) < TOUCH) {
    return 0;
  }

  return area > 0 ? 1 : -1;
}

function meetsItself(grid: Grid, prevBend: Int32Array, curState: number, next: number): boolean {
  const { none } = GRID_CONSTS;
  const { vx, vy } = grid;
  const curV = curState >> DIR_BITS;
  const ax = vx[curV] ?? 0;
  const ay = vy[curV] ?? 0;
  const bx = vx[next] ?? 0;
  const by = vy[next] ?? 0;
  const abx = bx - ax;
  const aby = by - ay;
  const aMinX = Math.min(ax, bx) - TOUCH;
  const aMaxX = Math.max(ax, bx) + TOUCH;
  const aMinY = Math.min(ay, by) - TOUCH;
  const aMaxY = Math.max(ay, by) + TOUCH;
  let segEnd = prevBend[curState] ?? none;
  while (segEnd !== none) {
    const segStart = prevBend[segEnd] ?? none;
    if (segStart === none) {
      break;
    }
    const q0 = segStart >> DIR_BITS;
    const q1 = segEnd >> DIR_BITS;
    const cx = vx[q0] ?? 0;
    const cy = vy[q0] ?? 0;
    const dx = vx[q1] ?? 0;
    const dy = vy[q1] ?? 0;
    if (Math.max(cx, dx) >= aMinX && Math.min(cx, dx) <= aMaxX && Math.max(cy, dy) >= aMinY && Math.min(cy, dy) <= aMaxY) {
      const o1 = orientSign(abx * (cy - ay) - aby * (cx - ax));
      const o2 = orientSign(abx * (dy - ay) - aby * (dx - ax));
      const cdx = dx - cx;
      const cdy = dy - cy;
      const o3 = orientSign(cdx * (ay - cy) - cdy * (ax - cx));
      const o4 = orientSign(cdx * (by - cy) - cdy * (bx - cx));
      if (o1 !== o2 && o3 !== o4) {
        return true;
      }
      if (
        (o1 === 0 && cx >= aMinX && cx <= aMaxX && cy >= aMinY && cy <= aMaxY) ||
        (o2 === 0 && dx >= aMinX && dx <= aMaxX && dy >= aMinY && dy <= aMaxY) ||
        (o3 === 0 && ax >= Math.min(cx, dx) - TOUCH && ax <= Math.max(cx, dx) + TOUCH && ay >= Math.min(cy, dy) - TOUCH && ay <= Math.max(cy, dy) + TOUCH) ||
        (o4 === 0 && bx >= Math.min(cx, dx) - TOUCH && bx <= Math.max(cx, dx) + TOUCH && by >= Math.min(cy, dy) - TOUCH && by <= Math.max(cy, dy) + TOUCH)
      ) {
        return true;
      }
    }
    segEnd = segStart;
  }

  return false;
}

function octileToBox(px: number, py: number, box: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number }): number {
  const dx = px < box.minX ? box.minX - px : px > box.maxX ? px - box.maxX : 0;
  const dy = py < box.minY ? box.minY - py : py > box.maxY ? py - box.maxY : 0;

  return dx > dy ? dx + DIAG_EXTRA * dy : dy + DIAG_EXTRA * dx;
}

interface BfsQuery {
  readonly ends: Ends;
  readonly crossCost: number;
  readonly from: number;
  readonly fromBox: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly fromPorts: readonly number[];
  readonly grid: Grid;
  readonly limit: number | undefined;
  readonly maxCrossings: number | undefined;
  readonly maxScore: number | undefined;
  readonly occupancy: Occupancy;
  readonly scratch: Scratch;
  readonly targetBox: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly to: number;
}

function runBackwardCrossBfs(query: BfsQuery): { readonly cap: number; readonly found: boolean } {
  const { lineCount, none } = GRID_CONSTS;
  const { crossCost, ends, from, fromBox, fromPorts, grid, limit, maxCrossings, maxScore, occupancy, scratch, targetBox, to } = query;
  const { extraLines, hasExtra, lineStart, lineVerts, outward, owner, ring, segBlocked, segPortBoxA, segPortBoxB, vLineA, vLineB, vPosA, vPosB, vx, vy } = grid;
  const { segBlock, segCross, segOcc, vertBlock, vertCross } = occupancy;
  const { maxX: fMaxX, maxY: fMaxY, minX: fMinX, minY: fMinY } = fromBox;
  const { maxX: tMaxX, maxY: tMaxY, minX: tMinX, minY: tMinY } = targetBox;
  scratch.bfsStamp += 1;
  const bStamp = scratch.bfsStamp;
  const { bfsBuckets, bfsDist, bfsLen, bfsSeen, isStart, mask, tileBit, tileWord } = scratch;
  let startCount = 0;
  for (const port of fromPorts) {
    mask.mark(tileWord[port] ?? 0, tileBit[port] ?? 0);
    if (!occupancy.pointConflicts(port)) {
      isStart[port] = bStamp;
      startCount += 1;
    }
  }
  bfsLen.fill(0);
  const bucket0 = bfsBuckets[0];
  if (startCount === 0 || bucket0 === undefined) {
    return { cap: 0, found: false };
  }
  for (const tp of portsOf(grid, to)) {
    mask.mark(tileWord[tp] ?? 0, tileBit[tp] ?? 0);
    if (!occupancy.pointConflicts(tp) && bfsSeen[tp] !== bStamp) {
      bfsSeen[tp] = bStamp;
      bfsDist[tp] = 0;
      const len = bfsLen[0] ?? 0;
      bucket0[len] = tp;
      bfsLen[0] = len + 1;
    }
  }
  const hasLimit = limit !== undefined;
  const limitPad = limit === undefined ? 0 : limit + LENGTH_EPSILON;
  const limitBudget = hasLimit ? limitPad : Number.POSITIVE_INFINITY;
  const maxScorePad = maxScore === undefined ? Number.POSITIVE_INFINITY : maxScore + LENGTH_EPSILON;
  let stopLayer = maxCrossings ?? NO_CAP;
  if (maxScore !== undefined) {
    const gapDx = Math.max(0, fMinX - tMaxX, tMinX - fMaxX);
    const gapDy = Math.max(0, fMinY - tMaxY, tMinY - fMaxY);
    stopLayer = Math.min(stopLayer, Math.floor((maxScorePad - (gapDx > gapDy ? gapDx + DIAG_EXTRA * gapDy : gapDy + DIAG_EXTRA * gapDx)) / crossCost));
  }
  if (stopLayer < 0) {
    return { cap: 0, found: false };
  }
  let curLayer = 0;
  let remaining = bfsLen[0] ?? 0;
  let firstStart = none;
  let nextDist = 0;

  const tryStep = (line: number, pos: number, sign: number): number => {
    const nextPos = pos + sign;
    const start = lineStart[line] ?? 0;
    const end = lineStart[line + 1] ?? start;
    if (nextPos < start || nextPos >= end) {
      return 0;
    }
    const v = lineVerts[nextPos] ?? 0;
    if (bfsSeen[v] === bStamp && (bfsDist[v] ?? NO_CAP) <= nextDist) {
      return 0;
    }
    const segIdx = sign > 0 ? pos : pos - 1;
    const stepDist = nextDist + (segCross[segIdx] ?? 0);
    if (stepDist > stopLayer || (bfsSeen[v] === bStamp && (bfsDist[v] ?? NO_CAP) <= stepDist)) {
      return 0;
    }
    if ((segBlocked[segIdx] ?? 1) !== 0 || (segOcc[segIdx] ?? 0) !== 0 || (segBlock[segIdx] ?? 0) !== 0 || (vertBlock[v] ?? 0) !== 0) {
      return 0;
    }
    if (!segmentRegionsOpen(grid, segIdx, ends)) {
      return 0;
    }
    const boxA = segPortBoxA[segIdx] ?? none;
    const boxB = segPortBoxB[segIdx] ?? none;
    if ((boxA !== none && boxA !== from && boxA !== to) || (boxB !== none && boxB !== from && boxB !== to)) {
      return 0;
    }
    if ((owner[v] ?? none) !== none && ring[v] === 0 && (isStart[v] !== bStamp || sign !== ((outward[v] ?? 0) < lineCount ? -1 : 1))) {
      return 0;
    }
    const px = vx[v] ?? 0;
    const py = vy[v] ?? 0;
    const budget = Math.min(limitBudget, maxScorePad - stepDist * crossCost);
    const fdx = Math.max(0, fMinX - px, px - fMaxX);
    const tdx = Math.max(0, tMinX - px, px - tMaxX);
    if (fdx + tdx > budget) {
      return 0;
    }
    const fdy = Math.max(0, fMinY - py, py - fMaxY);
    const tdy = Math.max(0, tMinY - py, py - tMaxY);
    if (fdy + tdy > budget) {
      return 0;
    }
    const fDist = fdx > fdy ? fdx + DIAG_EXTRA * fdy : fdy + DIAG_EXTRA * fdx;
    const tDist = tdx > tdy ? tdx + DIAG_EXTRA * tdy : tdy + DIAG_EXTRA * tdx;
    if (fDist + tDist > budget) {
      return 0;
    }
    bfsSeen[v] = bStamp;
    bfsDist[v] = stepDist;
    mask.mark(tileWord[v] ?? 0, tileBit[v] ?? 0);
    const nb = stepDist & BFS_BUCKET_MASK;
    const bucket = bfsBuckets[nb];
    const len = bfsLen[nb] ?? 0;
    if (bucket === undefined || len >= bucket.length) {
      return 0;
    }
    bucket[len] = v;
    bfsLen[nb] = len + 1;

    return 1;
  };

  const expandVertex = (u: number): number => {
    if (owner[u] === to) {
      if (ring[u] !== 0) {
        return tryStep(vLineA[u] ?? 0, vPosA[u] ?? 0, 1) + tryStep(vLineA[u] ?? 0, vPosA[u] ?? 0, -1);
      }

      return tryStep(vLineA[u] ?? 0, vPosA[u] ?? 0, (outward[u] ?? 0) < lineCount ? 1 : -1);
    }
    let pushed = 0;
    const lineA = vLineA[u] ?? none;
    if (lineA !== none) {
      const posA = vPosA[u] ?? 0;
      pushed += tryStep(lineA, posA, 1) + tryStep(lineA, posA, -1);
    }
    const lineB = vLineB[u] ?? none;
    if (lineB !== none) {
      const posB = vPosB[u] ?? 0;
      pushed += tryStep(lineB, posB, 1) + tryStep(lineB, posB, -1);
    }
    if ((hasExtra[u] ?? 0) !== 0) {
      for (let ei = 0, extra = extraLines.get(u) ?? []; ei < extra.length; ei += EXTRA_PAIR_STRIDE) {
        const line = extra[ei] ?? none;
        if (line !== none) {
          const posE = extra[ei + 1] ?? 0;
          pushed += tryStep(line, posE, 1) + tryStep(line, posE, -1);
        }
      }
    }

    return pushed;
  };

  while (remaining > 0 && curLayer <= stopLayer) {
    const bIdx = curLayer & BFS_BUCKET_MASK;
    const bucket = bfsBuckets[bIdx];
    if (bucket === undefined || (bfsLen[bIdx] ?? 0) === 0) {
      curLayer += 1;
      continue;
    }
    for (let bi = 0; bi < (bfsLen[bIdx] ?? 0); bi += 1) {
      remaining -= 1;
      const u = bucket[bi] ?? 0;
      const dist = bfsDist[u] ?? 0;
      if (dist !== curLayer) {
        continue;
      }
      if (isStart[u] === bStamp) {
        firstStart = firstStart === none ? dist : firstStart;
        stopLayer = Math.min(stopLayer, dist);
        continue;
      }
      nextDist = dist + (vertCross[u] ?? 0);
      if (nextDist > stopLayer) {
        continue;
      }
      remaining += expandVertex(u);
    }
    bfsLen[bIdx] = 0;
    curLayer += 1;
  }

  return { cap: stopLayer + 1, found: firstStart !== none };
}

type SearchAttempt = Path | 'budget' | undefined;

/** The cheapest octilinear path between two nodes' ports within limits, or undefined when none exists. */
export function search(input: Search): Path | undefined {
  const { lineCount, none } = GRID_CONSTS;
  const { counter, force, from, grid, history, limit, maxCrossings, maxScore, occupancy, scratch, to, weights } = input;
  const { conflict: conflictCost, crossing: crossCost, history: historyCost } = weights;
  const { extraLines, hasExtra, lineFamily, lineS, lineStart, lineVerts, outward, owner, ring, vLineA, vLineB, vPosA, vPosB, vx, vy } = grid;
  const ends: Ends = { allowed: allowedSubgraphs(grid, from, to), from, to };
  const fromSubgraph = grid.nodeSubgraph[from] ?? none;
  const toSubgraph = grid.nodeSubgraph[to] ?? none;
  const fromInward = fromSubgraph !== none && ends.allowed[fromSubgraph] === 1;
  const toInward = toSubgraph !== none && ends.allowed[toSubgraph] === 1;
  const arrivalOf = (dir: number): number => (toInward ? dir : (dir + lineCount) & DIR_MASK);
  const blocksTransit = (vertex: number, vertexOwner: number): boolean => vertexOwner !== none && (ring[vertex] === 0 || vertexOwner === from || vertexOwner === to);
  const target = grid.boxes[to];
  const source = grid.boxes[from];
  scratch.mask.clear();
  if (target === undefined || source === undefined) {
    return undefined;
  }
  const targetBox = { maxX: target.right, maxY: target.bottom, minX: target.left, minY: target.top };
  const fromPorts = portsOf(grid, from);
  let fMinX = grid.cols;
  let fMaxX = -1;
  let fMinY = grid.rows;
  let fMaxY = -1;
  for (const port of fromPorts) {
    const px = vx[port] ?? 0;
    const py = vy[port] ?? 0;
    fMinX = Math.min(fMinX, px);
    fMaxX = Math.max(fMaxX, px);
    fMinY = Math.min(fMinY, py);
    fMaxY = Math.max(fMaxY, py);
  }
  const fromBox = { maxX: fMaxX, maxY: fMaxY, minX: fMinX, minY: fMinY };
  const block = force ? undefined : occupancy;
  const cand = { arriving: false, flags: 0, line: 0, sBend: 0, sStart: 0, sW: 0, w: 0 };
  let lpLine = none;
  let lpPos = none;
  let curState = 0;
  let curStamp = 0;
  let curBStamp = 0;
  let curUseBfs = false;
  let curBfsCap = 0;
  let curConf = 0;
  let curCross = 0;
  let curLen = 0;
  let curTurn = 0;
  let curWind = 0;
  let curWindLow = 0;
  let curWindHigh = 0;

  const findLP = (vertex: number, family: number): boolean => {
    const lineA = vLineA[vertex] ?? none;
    if (lineA !== none && lineFamily[lineA] === family) {
      lpLine = lineA;
      lpPos = vPosA[vertex] ?? none;

      return true;
    }
    const lineB = vLineB[vertex] ?? none;
    if (lineB !== none && lineFamily[lineB] === family) {
      lpLine = lineB;
      lpPos = vPosB[vertex] ?? none;

      return true;
    }
    if ((hasExtra[vertex] ?? 0) !== 0) {
      for (let ei = 0, extra = extraLines.get(vertex) ?? []; ei < extra.length; ei += EXTRA_PAIR_STRIDE) {
        const line = extra[ei] ?? none;
        if (line !== none && lineFamily[line] === family) {
          lpLine = line;
          lpPos = extra[ei + 1] ?? none;

          return true;
        }
      }
    }

    return false;
  };

  const fillWalkRun = (dir: number, minDist: number, isTurn: boolean): boolean => {
    if (lpLine === none || lpPos === none) {
      return false;
    }
    const sign = dir < lineCount ? 1 : -1;
    const sStart = lineS[lpPos] ?? 0;
    const lStart = lineStart[lpLine] ?? 0;
    const lEnd = lineStart[lpLine + 1] ?? lStart;
    let k = lpPos;
    for (let steps = 0; steps < lEnd - lStart; steps += 1) {
      const nextPos = k + sign;
      const segIdx = sign > 0 ? k : k - 1;
      if (
        nextPos < lStart ||
        nextPos >= lEnd ||
        !segmentTraversable(grid, segIdx, ends) ||
        (block !== undefined && ((block.segOcc[segIdx] ?? 0) !== 0 || (block.segBlock[segIdx] ?? 0) !== 0))
      ) {
        return false;
      }
      const w = lineVerts[nextPos] ?? 0;
      if (block !== undefined && (block.vertBlock[w] ?? 0) !== 0) {
        return false;
      }
      const wOwner = owner[w] ?? none;
      const arriving = wOwner === to && outward[w] === arrivalOf(dir);
      const sW = lineS[nextPos] ?? 0;
      if (arriving) {
        if (isTurn && Math.abs(sW - sStart) < MIN_PORT_STUB_U - LENGTH_EPSILON) {
          return false;
        }
        cand.arriving = true;
        cand.flags = FLAG_START_BEND | FLAG_END_PORT;
        cand.line = lpLine;
        cand.sBend = sStart;
        cand.sStart = sStart;
        cand.sW = sW;
        cand.w = w;

        return true;
      }
      if (blocksTransit(w, wOwner)) {
        return false;
      }
      if (Math.abs(sW - sStart) >= minDist - LENGTH_EPSILON) {
        cand.arriving = false;
        cand.flags = FLAG_START_BEND;
        cand.line = lpLine;
        cand.sBend = sStart;
        cand.sStart = sStart;
        cand.sW = sW;
        cand.w = w;

        return true;
      }
      k = nextPos;
    }

    return false;
  };

  const fillStepStraight = (heading: number, sBend: number): boolean => {
    const sign = heading < lineCount ? 1 : -1;
    const nextPos = lpPos + sign;
    const lStart = lineStart[lpLine] ?? 0;
    const lEnd = lineStart[lpLine + 1] ?? lStart;
    const segIdx = sign > 0 ? lpPos : lpPos - 1;
    if (
      nextPos < lStart ||
      nextPos >= lEnd ||
      !segmentTraversable(grid, segIdx, ends) ||
      (block !== undefined && ((block.segOcc[segIdx] ?? 0) !== 0 || (block.segBlock[segIdx] ?? 0) !== 0))
    ) {
      return false;
    }
    const w = lineVerts[nextPos] ?? 0;
    if (block !== undefined && (block.vertBlock[w] ?? 0) !== 0) {
      return false;
    }
    const wOwner = owner[w] ?? none;
    const arriving = wOwner === to && outward[w] === arrivalOf(heading);
    if (!arriving && blocksTransit(w, wOwner)) {
      return false;
    }
    const sW = lineS[nextPos] ?? 0;
    if (arriving && Math.abs(sW - sBend) < MIN_PORT_STUB_U - LENGTH_EPSILON) {
      return false;
    }
    cand.arriving = arriving;
    cand.flags = arriving ? FLAG_END_PORT : 0;
    cand.line = lpLine;
    cand.sBend = sBend;
    cand.sStart = lineS[lpPos] ?? 0;
    cand.sW = sW;
    cand.w = w;

    return true;
  };

  const tryTransition = (nextDir: number, delta: number, bendConflicts: number): void => {
    const { bfsDist, bfsSeen, conflicts: sConflicts, crossings: sCrossings, length: sLength, prevBend: sPrevBend, previous: sPrevious, queue, sBendStart, score: sScore, seen, settled, turning: sTurning, vertexSettled, winding: sWinding, windingHigh: sWindingHigh, windingLow: sWindingLow } = scratch;
    const { arriving, flags, line, sBend, sStart, sW, w } = cand;
    const nextState = (w << DIR_BITS) | nextDir;
    if (settled[nextState] === curStamp) {
      return;
    }
    occupancy.evalStep(line, sStart, sW, flags);
    let stepConf = bendConflicts + occupancy.stepConflicts;
    const stepCross = occupancy.stepCrossings;
    if (delta === 0 && stepCross > 0 && owner[curState >> DIR_BITS] === none) {
      for (let k = 0; k < stepCross; k += 1) {
        if (occupancy.hopOverlaps(line, sBend, sW, occupancy.crossBuf[k] ?? 0)) {
          stepConf += 1;
          break;
        }
      }
    }
    if (stepConf > 0 && !force) {
      return;
    }
    const nextCrossings = curCross + stepCross;
    const bfsValue = bfsDist[w] ?? curBfsCap;
    const hCross = curUseBfs && !arriving ? (bfsSeen[w] === curBStamp && bfsValue < curBfsCap ? bfsValue : curBfsCap) : 0;
    if (maxCrossings !== undefined && nextCrossings + hCross > maxCrossings) {
      return;
    }
    const nextConflicts = curConf + (stepConf > 0 ? stepConf * (conflictCost + historyCost * (history[w] ?? 0)) : 0);
    const nextLength = curLen + Math.abs(sW - sStart);
    const remaining = arriving ? 0 : octileToBox(vx[w] ?? 0, vy[w] ?? 0, targetBox);
    if (limit !== undefined && nextLength + remaining > limit + EPSILON) {
      return;
    }
    const nextTurning = curTurn + (delta === 0 ? 0 : 1);
    const nextScore = nextLength + crossCost * nextCrossings + nextConflicts + BEND_PENALTY * nextTurning;
    const estimate = nextScore + remaining + crossCost * hCross;
    if (maxScore !== undefined && estimate > maxScore + EPSILON) {
      return;
    }
    if (seen[nextState] === curStamp) {
      const diff = (sScore[nextState] ?? 0) - nextScore;
      if (Math.abs(diff) > EPSILON ? diff <= 0 : (sTurning[nextState] ?? 0) <= nextTurning) {
        return;
      }
    }
    const nextWinding = curWind + delta;
    const nextWindingHigh = Math.max(curWindHigh, nextWinding);
    const nextWindingLow = Math.min(curWindLow, nextWinding);
    if (nextWindingHigh - nextWindingLow >= lineCount && (delta !== 0 || vertexSettled[w] === curStamp) && meetsItself(grid, sPrevBend, curState, w)) {
      return;
    }
    const curPrevBend = sPrevBend[curState] ?? none;
    seen[nextState] = curStamp;
    sConflicts[nextState] = nextConflicts;
    sCrossings[nextState] = nextCrossings;
    sLength[nextState] = nextLength;
    sScore[nextState] = nextScore;
    sTurning[nextState] = nextTurning;
    sPrevious[nextState] = curState;
    sPrevBend[nextState] = delta === 0 && curPrevBend !== none ? curPrevBend : curState;
    sBendStart[nextState] = sBend;
    sWinding[nextState] = nextWinding;
    sWindingLow[nextState] = nextWindingLow;
    sWindingHigh[nextState] = nextWindingHigh;
    queue.push(estimate, nextTurning, nextState);
  };

  const tryTurns = (vertex: number, heading: number): void => {
    if ((hasExtra[vertex] ?? 0) === 0) {
      const hFam = heading & LINE_MASK;
      const lineA = vLineA[vertex] ?? none;
      const lineB = vLineB[vertex] ?? none;
      let otherLine = none;
      let otherPos = none;
      if (lineA !== none && lineFamily[lineA] !== hFam) {
        otherLine = lineA;
        otherPos = vPosA[vertex] ?? none;
      } else if (lineB !== none && lineFamily[lineB] !== hFam) {
        otherLine = lineB;
        otherPos = vPosB[vertex] ?? none;
      }
      if (otherLine === none || otherPos === none) {
        return;
      }
      const otherFam = lineFamily[otherLine] ?? none;
      let delta = 0;
      if (otherFam === ((hFam + 1) & LINE_MASK)) {
        delta = 1;
      } else if (otherFam === ((hFam + LINE_MASK) & LINE_MASK)) {
        delta = -1;
      }
      if (delta === 0) {
        return;
      }
      lpLine = otherLine;
      lpPos = otherPos;
      const newDir = (heading + delta) & DIR_MASK;
      if (!fillWalkRun(newDir, MIN_BEND_U, true)) {
        return;
      }
      const bendBad = occupancy.pointConflicts(vertex);
      if (bendBad && !force) {
        return;
      }
      tryTransition(newDir, delta, bendBad ? 1 : 0);

      return;
    }
    let bendBad: boolean | undefined;
    for (const delta of TURN_DELTAS) {
      const newDir = (heading + delta) & DIR_MASK;
      if (!findLP(vertex, newDir & LINE_MASK) || !fillWalkRun(newDir, MIN_BEND_U, true)) {
        continue;
      }
      bendBad ??= occupancy.pointConflicts(vertex);
      if (bendBad && !force) {
        return;
      }
      tryTransition(newDir, delta, bendBad ? 1 : 0);
    }
  };

  const runAstar = (useBfs: boolean, bfsCap: number, fastLimit: number): SearchAttempt => {
    scratch.stamp += 1;
    const stamp = scratch.stamp;
    const bStamp = scratch.bfsStamp;
    curStamp = stamp;
    curBStamp = bStamp;
    curUseBfs = useBfs;
    curBfsCap = bfsCap;
    const { bfsDist, bfsSeen, conflicts: sConflicts, crossings: sCrossings, length: sLength, mask, prevBend: sPrevBend, previous: sPrevious, queue, sBendStart, score: sScore, seen, settled, tileBit, tileWord, turning: sTurning, vertexSettled, winding: sWinding, windingHigh: sWindingHigh, windingLow: sWindingLow } = scratch;
    queue.clear();
    for (const port of fromPorts) {
      mask.mark(tileWord[port] ?? 0, tileBit[port] ?? 0);
      const occupied = occupancy.pointConflicts(port);
      if (occupied && !force) {
        continue;
      }
      const startConflicts = occupied ? conflictCost + historyCost * (history[port] ?? 0) : 0;
      const remaining = octileToBox(vx[port] ?? 0, vy[port] ?? 0, targetBox);
      const hCross = useBfs ? (bfsSeen[port] === bStamp && (bfsDist[port] ?? bfsCap) < bfsCap ? (bfsDist[port] ?? bfsCap) : bfsCap) : 0;
      const estimate = startConflicts + remaining + crossCost * hCross;
      if ((limit !== undefined && remaining > limit + EPSILON) || (maxCrossings !== undefined && hCross > maxCrossings) || (maxScore !== undefined && estimate > maxScore + EPSILON)) {
        continue;
      }
      const state = (port << DIR_BITS) | (fromInward ? ((outward[port] ?? 0) + lineCount) & DIR_MASK : (outward[port] ?? none));
      seen[state] = stamp;
      sConflicts[state] = startConflicts;
      sCrossings[state] = 0;
      sLength[state] = 0;
      sScore[state] = startConflicts;
      sTurning[state] = 0;
      sPrevious[state] = none;
      sPrevBend[state] = none;
      sBendStart[state] = lineS[vPosA[port] ?? 0] ?? 0;
      sWinding[state] = 0;
      sWindingLow[state] = 0;
      sWindingHigh[state] = 0;
      queue.push(estimate, 0, state);
    }
    let pops = 0;
    while (queue.size > 0) {
      if (maxScore !== undefined && queue.peekEstimate() > maxScore + EPSILON) {
        return undefined;
      }
      if (fastLimit > 0 && pops >= fastLimit) {
        return 'budget';
      }
      const state = queue.pop();
      if (settled[state] === stamp) {
        continue;
      }
      settled[state] = stamp;
      pops += 1;
      const vertex = state >> DIR_BITS;
      vertexSettled[vertex] = stamp;
      mask.mark(tileWord[vertex] ?? 0, tileBit[vertex] ?? 0);
      counter.expanded += 1;
      const eConflicts = sConflicts[state] ?? 0;
      const eCrossings = sCrossings[state] ?? 0;
      if (fastLimit > 0 && eCrossings > 0) {
        return 'budget';
      }
      const eLength = sLength[state] ?? 0;
      const eTurning = sTurning[state] ?? 0;
      if (owner[vertex] === to) {
        const vertices: number[] = [];
        for (let at = state; at !== none; at = sPrevious[at] ?? none) {
          vertices.unshift(at >> DIR_BITS);
        }

        return { conflicts: eConflicts, crossings: eCrossings, length: eLength, turning: eTurning, vertices };
      }
      const heading = state & DIR_MASK;
      curState = state;
      curConf = eConflicts;
      curCross = eCrossings;
      curLen = eLength;
      curTurn = eTurning;
      curWind = sWinding[state] ?? 0;
      curWindHigh = sWindingHigh[state] ?? 0;
      curWindLow = sWindingLow[state] ?? 0;
      const hasCurLP = findLP(vertex, heading & LINE_MASK);
      if (owner[vertex] === from) {
        if (hasCurLP && fillWalkRun(heading, MIN_PORT_STUB_U, false)) {
          tryTransition(heading, 0, 0);
        }
        continue;
      }
      if (hasCurLP && fillStepStraight(heading, sBendStart[state] ?? 0)) {
        tryTransition(heading, 0, 0);
      }
      if (owner[vertex] !== none) {
        continue;
      }
      tryTurns(vertex, heading);
    }

    return undefined;
  };

  if (force) {
    const forced = runAstar(false, 0, 0);

    return forced === 'budget' ? undefined : forced;
  }
  const fast = runAstar(false, 0, FAST_POP_BUDGET);
  if (fast !== 'budget') {
    return fast;
  }
  scratch.mask.clear();
  const bfs = runBackwardCrossBfs({ crossCost, ends, from, fromBox, fromPorts, grid, limit, maxCrossings, maxScore, occupancy, scratch, targetBox, to });
  if (!bfs.found) {
    return undefined;
  }
  const guided = runAstar(true, bfs.cap, 0);

  return guided === 'budget' ? undefined : guided;
}

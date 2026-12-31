import type { RouteEdge, RouteNode, RouteSubgraph } from './graph-route-check';
import { buildGridFromBoxes, pointToSegDistSq } from './graph-route-lines';
import type { FamilyBounds } from './graph-route-lines';
import { collectPartnerRoutes, collectRunConflictRoutes, collectStrictCrossings } from './graph-route-query';
import type { LineRun, OccupiedSeg } from './graph-route-query';
import { snap } from './graph-route-snap';
import { buildSubgraphLayout } from './graph-route-subgraph';
import type { Rect } from './routing';

/** Grid pitch in pixels shared across all four octilinear orientations. */
export const GRID_PITCH = 14;
/** Minimum margin of grid tracks outside the node bounding box. */
export const OUTER_TRACKS = 3;
/** Sentinel indicating no direction, owner, or line. */
export const NONE = -1;

const DIR_EAST = 0;
const DIR_SE = 1;
const DIR_SOUTH = 2;
const DIR_SW = 3;
const DIR_WEST = 4;
const DIR_NW = 5;
const DIR_NORTH = 6;
const DIR_NE = 7;
const HALF_DIVISOR = 2;

/** Outward orthogonal direction from each bounding-box face. */
export const OUT = { east: DIR_EAST, north: DIR_NORTH, south: DIR_SOUTH, west: DIR_WEST } as const;

const STEPS: readonly (readonly [number, number])[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/** Count of octilinear travel headings (0..7). */
export const DIRECTIONS = STEPS.length;
/** Count of line orientation families (H, D+, V, D-). */
export const LINES = DIRECTIONS / HALF_DIVISOR;
/** Maximum allowed bend step in units of 45 degrees. */
export const MAX_TURN = 1;
/** Diagonal pair bitmask constant preserved for memo parameter parity. */
export const BOTH_DIAGONALS = 3;

const FAM_H = 0;
const FAM_DP = 1;
const FAM_V = 2;
const FAM_DM = 3;
const FAM_MASK = 3;
const INV_SQRT2 = Math.SQRT1_2;
const SQRT2 = Math.SQRT2;
const NODE_CLEARANCE_PX = 10;
const HOP_RADIUS_PX = 4;
const TRACK_CLEARANCE_PX = 9;
const HOP_CLEAR_PX = 8;
const HOP_BOX_CLEARANCE_U = (NODE_CLEARANCE_PX + HOP_RADIUS_PX) / GRID_PITCH;
const TRACK_CLEARANCE_U = TRACK_CLEARANCE_PX / GRID_PITCH;
const HOP_CLEAR_U = HOP_CLEAR_PX / GRID_PITCH;
const CROSS_REACH_U = TRACK_CLEARANCE_U * SQRT2;
const ADJACENT_REACH_U = 1.5;
const EPS = 1e-6;
const DIR_EPS = 1e-5;
const SNAP_EPS = 1e-9;
const MAX_CROSS_BUF = 256;
const EXTRA_PAIR_STRIDE = 2;
const CELL_PAD = 2;
const CELL_FAST_MAX_LEN = 2;
const HOP_BOX_LIM = HOP_BOX_CLEARANCE_U - EPS;
const HOP_BOX_LIM_SQ = HOP_BOX_LIM * HOP_BOX_LIM;
const TRACK_LIM = TRACK_CLEARANCE_U - EPS;
const TRACK_LIM_SQ = TRACK_LIM * TRACK_LIM;
const MULTI_BOX = -HALF_DIVISOR;
const FLAG_START_BEND = 1;
const FLAG_END_PORT = 2;

const PX_OFF = new Float64Array([0, INV_SQRT2, 1, INV_SQRT2]);
const PX_S = new Float64Array([1, INV_SQRT2, 0, -INV_SQRT2]);
const PY_OFF = new Float64Array([1, -INV_SQRT2, 0, INV_SQRT2]);
const PY_S = new Float64Array([0, INV_SQRT2, 1, INV_SQRT2]);
const CY_X = new Float64Array([0, INV_SQRT2, 1, INV_SQRT2]);
const CY_Y = new Float64Array([1, -INV_SQRT2, 0, INV_SQRT2]);
const INT_A = new Float64Array([0, 1, 0, -1, 1, 0, -1, 0, 0, 1, 0, -1, -1, 0, 1, 0]);
const INT_B = new Float64Array([0, SQRT2, 1, SQRT2, SQRT2, 0, SQRT2, 1, 1, -SQRT2, 0, SQRT2, SQRT2, -1, -SQRT2, 0]);
const INT_INV_B = new Float64Array([0, INV_SQRT2, 1, INV_SQRT2, INV_SQRT2, 0, INV_SQRT2, 1, 1, -INV_SQRT2, 0, INV_SQRT2, INV_SQRT2, -1, -INV_SQRT2, 0]);

/** Prebuilt isotropic 4-family octilinear routing graph. */
export interface Grid {
  readonly boxes: readonly Rect[];
  readonly cols: number;
  readonly rows: number;
  readonly left: number;
  readonly top: number;
  readonly vertexCount: number;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly owner: Int32Array;
  readonly outward: Int8Array;
  readonly ports: readonly (readonly number[])[];
  readonly lineCount: number;
  readonly lineFamily: Uint8Array;
  readonly lineOffset: Int32Array;
  readonly lineStart: Int32Array;
  readonly lineVerts: Int32Array;
  readonly lineS: Float64Array;
  readonly segBlocked: Uint8Array;
  readonly segPortBoxA: Int32Array;
  readonly segPortBoxB: Int32Array;
  /* Per segment, the codes of the innermost subgraphs it comes within the clearance of (`RAY_FLAG` marks a port ray of a merged node), or NONE. */
  readonly segRegionA: Int32Array;
  readonly segRegionB: Int32Array;
  readonly hasSubgraphs: boolean;
  readonly nodeCount: number;
  /* Per vertex, 1 on the boundary of a merged node, where `owner` names the node but other edges may pass. */
  readonly ring: Uint8Array;
  /* Per node, the subgraph it is merged onto or NONE; per subgraph, the node merged onto it or NONE and its parent or NONE. */
  readonly nodeSubgraph: Int32Array;
  readonly sgNode: Int32Array;
  readonly subgraphParents: Int32Array;
  /* Per node, its enclosing subgraphs from innermost out. */
  readonly nodeAncestors: readonly (readonly number[])[];
  readonly vLineA: Int32Array;
  readonly vPosA: Int32Array;
  readonly vLineB: Int32Array;
  readonly vPosB: Int32Array;
  readonly hasExtra: Uint8Array;
  readonly extraLines: ReadonlyMap<number, readonly number[]>;
  readonly bounds: FamilyBounds;
  readonly haloCell: Int16Array;
}

/** Conflict summary returned by `Occupancy.conflictsOf`. */
export interface ConflictSummary {
  readonly vertices: readonly number[];
  readonly routes: readonly number[];
}

/**
 * Returns the octilinear unit grid step vector `[dx, dy]` for heading `direction`.
 * @param direction - Heading index in `0..7`.
 * @returns Step deltas `[dx, dy]`.
 */
export function stepOf(direction: number): readonly [number, number] {
  return STEPS[direction] ?? [0, 0];
}

/**
 * Returns the outward orthogonal direction of a non-corner point on a box boundary, or `NONE`.
 * @param x - Point X coordinate.
 * @param y - Point Y coordinate.
 * @param box - Axis-aligned rectangle.
 * @returns Outward heading index (`0, 2, 4, 6`) or `NONE`.
 */
export function sideOut(x: number, y: number, box: Rect): number {
  if (Math.abs(x - box.right) < EPS && y > box.top + EPS && y < box.bottom - EPS) {
    return OUT.east;
  }
  if (Math.abs(y - box.bottom) < EPS && x > box.left + EPS && x < box.right - EPS) {
    return OUT.south;
  }
  if (Math.abs(x - box.left) < EPS && y > box.top + EPS && y < box.bottom - EPS) {
    return OUT.west;
  }
  if (Math.abs(y - box.top) < EPS && x > box.left + EPS && x < box.right - EPS) {
    return OUT.north;
  }

  return NONE;
}

/**
 * Unsigned angular turn distance between two octilinear headings in units of 45 degrees.
 * @param from - Incoming heading in `0..7`.
 * @param to - Outgoing heading in `0..7`.
 * @returns Turn steps in `0..4`.
 */
export function turn(from: number, to: number): number {
  const diff = Math.abs(from - to);

  return Math.min(diff, DIRECTIONS - diff);
}

/**
 * Signed angular turn from `from` to `to` (`+` clockwise in screen coordinates).
 * @param from - Incoming heading in `0..7`.
 * @param to - Outgoing heading in `0..7`.
 * @returns Signed turn in `-3..4`.
 */
export function signedTurn(from: number, to: number): number {
  const raw = (to - from + DIRECTIONS) % DIRECTIONS;

  return raw > LINES ? raw - DIRECTIONS : raw;
}

/**
 * Euclidean distance from `(x, y)` to axis-aligned box `box`.
 * @param x - Query X coordinate.
 * @param y - Query Y coordinate.
 * @param box - Target rectangle.
 * @returns Euclidean distance (0 when inside or on boundary).
 */
export function boxDistance(x: number, y: number, box: Rect): number {
  const dx = Math.max(0, box.left - x, x - box.right);
  const dy = Math.max(0, box.top - y, y - box.bottom);

  return Math.hypot(dx, dy);
}

/**
 * Returns the octilinear heading from vertex `from` to vertex `to`, or `NONE` if not collinear.
 * @param grid - Routing grid.
 * @param from - Source vertex index.
 * @param to - Destination vertex index.
 * @returns Heading index in `0..7` or `NONE`.
 */
export function directionOf(grid: Grid, from: number, to: number): number {
  const dx = (grid.vx[to] ?? 0) - (grid.vx[from] ?? 0);
  const dy = (grid.vy[to] ?? 0) - (grid.vy[from] ?? 0);
  if (Math.abs(dx) < DIR_EPS && Math.abs(dy) < DIR_EPS) {
    return NONE;
  }
  if (Math.abs(dy) < DIR_EPS) {
    return dx > 0 ? DIR_EAST : DIR_WEST;
  }
  if (Math.abs(dx) < DIR_EPS) {
    return dy > 0 ? DIR_SOUTH : DIR_NORTH;
  }
  if (Math.abs(Math.abs(dx) - Math.abs(dy)) < DIR_EPS) {
    if (dx > 0) {
      return dy > 0 ? DIR_SE : DIR_NE;
    }

    return dy > 0 ? DIR_SW : DIR_NW;
  }

  return NONE;
}

/**
 * Counts the ports each node needs and budgets a quarter of the busiest
 * node's ports per side, both between boxes and outside the drawing.
 * @param edges - One edge per distinct pair of nodes.
 * @returns The node degrees and the number of tracks per side.
 */
export function portDemand(edges: readonly RouteEdge[]): { readonly degrees: ReadonlyMap<string, number>; readonly tracksPerSide: number } {
  const degrees = new Map<string, number>();
  const sides = 4;
  for (const { from, to } of edges) {
    degrees.set(from, (degrees.get(from) ?? 0) + 1);
    degrees.set(to, (degrees.get(to) ?? 0) + 1);
  }

  return { degrees, tracksPerSide: Math.ceil(Math.max(0, ...degrees.values()) / sides) };
}

/**
 * Builds the normalized isotropic 4-family octilinear grid around snapped `nodes` and `subgraphs`.
 * @param nodes - Graph node geometries.
 * @param edges - Connections that need room to turn around the outermost nodes.
 * @param subgraphs - Placed subgraphs, already snapped, whose headers and boxes edges keep clear of.
 * @returns Constructed CSR grid with box clearance halos, subgraph regions and port assignments.
 */
export function buildGrid(nodes: readonly RouteNode[], edges: readonly RouteEdge[], subgraphs: readonly RouteSubgraph[] = []): Grid {
  const snapped = nodes.map(snap);
  const toBox = (x: number, y: number, width: number, height: number): Rect => ({
    bottom: Math.round((y + height / HALF_DIVISOR) / GRID_PITCH),
    left: Math.round((x - width / HALF_DIVISOR) / GRID_PITCH),
    right: Math.round((x + width / HALF_DIVISOR) / GRID_PITCH),
    top: Math.round((y - height / HALF_DIVISOR) / GRID_PITCH),
  });
  const rawBoxes: Rect[] = snapped.map((node) => toBox(node.x, node.y, node.width, node.height));
  const frameBoxes = [...rawBoxes, ...subgraphs.map((subgraph) => toBox(subgraph.x, subgraph.y, subgraph.width, subgraph.height))];
  const first = frameBoxes[0];
  const minLeft = Math.min(...frameBoxes.map((box) => box.left));
  const maxRight = Math.max(...frameBoxes.map((box) => box.right));
  const minTop = Math.min(...frameBoxes.map((box) => box.top));
  const maxBottom = Math.max(...frameBoxes.map((box) => box.bottom));
  const margin = Math.max(OUTER_TRACKS, portDemand(edges).tracksPerSide);
  const left = first === undefined ? 0 : minLeft - margin;
  const top = first === undefined ? 0 : minTop - margin;
  const cols = first === undefined ? 1 : maxRight - minLeft + 1 + margin * HALF_DIVISOR;
  const rows = first === undefined ? 1 : maxBottom - minTop + 1 + margin * HALF_DIVISOR;
  const layout = buildSubgraphLayout(snapped, subgraphs, { left, top });
  const normalised = rawBoxes.map((box): Rect => ({ bottom: box.bottom - top, left: box.left - left, right: box.right - left, top: box.top - top }));
  const solid = [...normalised.filter((_, at) => layout.merged[at] !== true), ...layout.headers];
  for (let i = 0; i < solid.length; i += 1) {
    const a = solid[i];
    for (let j = i + 1; j < solid.length; j += 1) {
      const b = solid[j];
      if (a && b && a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom) {
        throw new Error(`the boxes of ${snapped[i]?.id ?? ''} and ${snapped[j]?.id ?? ''} touch or overlap on the grid`);
      }
    }
  }

  return buildGridFromBoxes(normalised, { cols, left, rows, top }, layout);
}

interface GridRun extends LineRun {
  readonly pos0: number;
  readonly pos1: number;
}

/** Tracks placed routes along 4-family octilinear lines for fast analytic crossing and clearance checks. */
export class Occupancy {
  /* The active paths, indexed by job. The search cache needs their exact
     vertices, including temporary routes used to test a sibling swap. */
  private readonly paths = new Map<number, readonly number[]>();

  readonly occupiedPaths: ReadonlyMap<number, readonly number[]> = this.paths;

  readonly lineCounts: Int32Array;

  readonly segBlock: Int32Array;

  readonly segCross: Int32Array;

  readonly segOcc: Int32Array;

  readonly vertBlock: Int32Array;

  readonly vertCross: Int32Array;

  readonly vertOcc: Int32Array;

  readonly crossBuf = new Float64Array(MAX_CROSS_BUF);

  stepCrossings = 0;

  stepConflicts = 0;

  private readonly grid: Grid;

  private readonly cellOcc: Int32Array;

  private readonly segmentsByLine: OccupiedSeg[][];

  private readonly famBase: Int32Array;

  private readonly famCounts = new Int32Array(LINES);

  private readonly famMin: Int32Array;

  private readonly famMax: Int32Array;

  private totalSegments = 0;

  private readonly scan = { margin: 0, maxDist: 0, sL: 0, sO: 0, x: 0, y: 0 };

  private readonly seg = { endPort: false, forward: false, sFrom: 0, sTo: 0, startBend: false, x0: 0, x1: 0, y0: 0, y1: 0 };

  /**
   * Creates an empty occupancy state tied to `grid`.
   * @param grid - Routing grid produced by `buildGrid`.
   */
  constructor(grid: Grid) {
    this.grid = grid;
    this.cellOcc = new Int32Array(grid.cols * grid.rows);
    this.lineCounts = new Int32Array(grid.lineCount);
    this.segBlock = new Int32Array(grid.lineVerts.length);
    this.segCross = new Int32Array(grid.lineVerts.length);
    this.segOcc = new Int32Array(grid.lineVerts.length);
    this.vertBlock = new Int32Array(grid.vertexCount);
    this.vertCross = new Int32Array(grid.vertexCount);
    this.vertOcc = new Int32Array(grid.vertexCount);
    this.segmentsByLine = Array.from({ length: grid.lineCount }, () => []);
    const { dmCount, dmMin, dpCount, dpMin, hCount, vCount } = grid.bounds;
    this.famBase = new Int32Array([0, hCount, hCount + dpCount, hCount + dpCount + vCount]);
    this.famMin = new Int32Array([0, dpMin, 0, dmMin]);
    this.famMax = new Int32Array([hCount - 1, dpMin + dpCount - 1, vCount - 1, dmMin + dmCount - 1]);
  }

  /**
   * Checks whether crossing `(x, y)` lies closer than `NODE_CLEARANCE + HOP_RADIUS` (`14 px`) to any box.
   * @param x - Normalized X coordinate.
   * @param y - Normalized Y coordinate.
   * @returns True when `(x, y)` violates hop-to-box clearance.
   */
  pointNearAnyBox(x: number, y: number): boolean {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const { boxes, cols, haloCell, rows } = this.grid;
    const tag = cx >= 0 && cx < cols && cy >= 0 && cy < rows ? (haloCell[cy * cols + cx] ?? MULTI_BOX) : MULTI_BOX;
    if (tag === -1) {
      return false;
    }
    const end = tag >= 0 ? tag + 1 : boxes.length;
    for (let bi = tag >= 0 ? tag : 0; bi < end; bi += 1) {
      const box = boxes[bi];
      if (box === undefined) {
        continue;
      }
      const dx = Math.max(0, box.left - x, x - box.right);
      if (dx >= HOP_BOX_LIM) {
        continue;
      }
      const dy = Math.max(0, box.top - y, y - box.bottom);
      if (dy < HOP_BOX_LIM && dx * dx + dy * dy < HOP_BOX_LIM_SQ) {
        return true;
      }
    }

    return false;
  }

  /**
   * Places (`sign = 1`) or removes (`sign = -1`) a route's merged straight runs.
   * @param vertices - Vertex sequence describing the route.
   * @param id - Route index stored on occupied segments.
   * @param sign - `+1` to occupy, `-1` to vacate.
   */
  occupy(vertices: readonly number[], id: number, sign: number): void {
    if (sign > 0) {
      this.paths.set(id, vertices);
    } else {
      this.paths.delete(id);
    }
    const { lineFamily, lineOffset } = this.grid;
    for (const run of this.extractRuns(vertices)) {
      const f = lineFamily[run.line] ?? FAM_H;
      const off = lineOffset[run.line] ?? 0;
      const sLo = Math.min(run.s0, run.s1);
      const sHi = Math.max(run.s0, run.s1);
      const bucket = this.segmentsByLine[run.line];
      if (!bucket) {
        continue;
      }
      if (sign > 0) {
        const pxO = PX_OFF[f] ?? 0;
        const pxS = PX_S[f] ?? 0;
        const pyO = PY_OFF[f] ?? 0;
        const pyS = PY_S[f] ?? 0;
        bucket.push({ id, sHi, sLo, x0: pxO * off + pxS * sLo, x1: pxO * off + pxS * sHi, y0: pyO * off + pyS * sLo, y1: pyO * off + pyS * sHi });
        this.lineCounts[run.line] = (this.lineCounts[run.line] ?? 0) + 1;
        this.famCounts[f] = (this.famCounts[f] ?? 0) + 1;
        this.totalSegments += 1;
        this.updateRunMasks(run, 1);
      } else if (this.removeRun(run.line, id, sLo, sHi)) {
        this.updateRunMasks(run, -1);
      }
    }
  }

  /**
   * Evaluates crossings and conflicts for moving from `sFrom` to `sTo` along `line`.
   * Writes results to `stepCrossings`, `stepConflicts`, and `crossBuf`.
   * @param line - Line index in `grid`.
   * @param sFrom - Start arc-length along `line`.
   * @param sTo - End arc-length along `line`.
   * @param flags - Bitmask (`1 = startsAtBend`, `2 = endsAtPort`).
   */
  evalStep(line: number, sFrom: number, sTo: number, flags: number): void {
    this.stepCrossings = 0;
    this.stepConflicts = 0;
    if (this.totalSegments === 0) {
      return;
    }
    const { lineCounts, segmentsByLine, seg } = this;
    const { cols, lineFamily, lineOffset, rows } = this.grid;
    const f = lineFamily[line] ?? FAM_H;
    const off = lineOffset[line] ?? 0;
    const pxO = PX_OFF[f] ?? 0;
    const pxS = PX_S[f] ?? 0;
    const pyO = PY_OFF[f] ?? 0;
    const pyS = PY_S[f] ?? 0;
    if (Math.abs(sTo - sFrom) <= CELL_FAST_MAX_LEN) {
      const sMid = (sFrom + sTo) / HALF_DIVISOR;
      const mcx = Math.floor(pxO * off + pxS * sMid);
      const mcy = Math.floor(pyO * off + pyS * sMid);
      if (mcx >= 0 && mcx < cols && mcy >= 0 && mcy < rows && (this.cellOcc[mcy * cols + mcx] ?? 0) === 0) {
        return;
      }
    }
    const sLo = Math.min(sFrom, sTo);
    const sHi = Math.max(sFrom, sTo);
    seg.x0 = pxO * off + pxS * sFrom;
    seg.y0 = pyO * off + pyS * sFrom;
    seg.x1 = pxO * off + pxS * sTo;
    seg.y1 = pyO * off + pyS * sTo;
    seg.sFrom = sFrom;
    seg.sTo = sTo;
    seg.forward = sTo >= sFrom;
    seg.startBend = (flags & FLAG_START_BEND) !== 0;
    seg.endPort = (flags & FLAG_END_PORT) !== 0;
    if ((lineCounts[line] ?? 0) > 0) {
      for (const e of segmentsByLine[line] ?? []) {
        if (sLo < e.sHi + TRACK_CLEARANCE_U - EPS && sHi > e.sLo - TRACK_CLEARANCE_U + EPS) {
          this.stepConflicts += 1;
        }
      }
    }
    const sMin = sLo - CROSS_REACH_U;
    const sMax = sHi + CROSS_REACH_U;
    for (let otherFamily = 0; otherFamily < LINES; otherFamily += 1) {
      if (otherFamily === f || (this.famCounts[otherFamily] ?? 0) === 0) {
        continue;
      }
      const pair = (f << HALF_DIVISOR) | otherFamily;
      const a = INT_A[pair] ?? 0;
      const invB = INT_INV_B[pair] ?? 0;
      const v0 = (sMin - a * off) * invB;
      const v1 = (sMax - a * off) * invB;
      const lo = Math.max(this.famMin[otherFamily] ?? 0, Math.ceil(Math.min(v0, v1) - EPS));
      const hi = Math.min(this.famMax[otherFamily] ?? -1, Math.floor(Math.max(v0, v1) + EPS));
      const baseLine = this.famBase[otherFamily] ?? 0;
      const minOff = this.famMin[otherFamily] ?? 0;
      const margin = ((otherFamily ^ f) & 1) === 0 ? TRACK_CLEARANCE_U : CROSS_REACH_U;
      const revPair = (otherFamily << HALF_DIVISOR) | f;
      for (let o = lo; o <= hi; o += 1) {
        const otherLine = baseLine + (o - minOff);
        if ((lineCounts[otherLine] ?? 0) === 0) {
          continue;
        }
        const sL = a * off + (INT_B[pair] ?? 0) * o;
        this.scan.sL = sL;
        this.scan.sO = (INT_A[revPair] ?? 0) * o + (INT_B[revPair] ?? 0) * off;
        this.scan.margin = margin;
        this.scan.maxDist = Math.max(Math.abs(sL - sLo), Math.abs(sHi - sL)) + TRACK_CLEARANCE_U;
        this.scan.x = pxO * off + pxS * sL;
        this.scan.y = pyO * off + pyS * sL;
        this.scanOtherLineStep(segmentsByLine[otherLine] ?? [], otherLine, line);
      }
    }
    this.checkLocalHopOverlaps();
  }

  /**
   * Returns true if vertex `vertex` lies closer than `TRACK_CLEARANCE` to any occupied segment.
   * @param vertex - Grid vertex index.
   * @returns True when bending at `vertex` violates track clearance.
   */
  pointConflicts(vertex: number): boolean {
    if (this.totalSegments === 0) {
      return false;
    }
    if ((this.vertOcc[vertex] ?? 0) > 0) {
      return true;
    }
    const { cols, rows, vx, vy } = this.grid;
    const px = vx[vertex] ?? 0;
    const py = vy[vertex] ?? 0;
    const cx = Math.floor(px);
    const cy = Math.floor(py);
    if (cx >= 0 && cx < cols && cy >= 0 && cy < rows && (this.cellOcc[cy * cols + cx] ?? 0) === 0) {
      return false;
    }
    for (let f = 0; f < LINES; f += 1) {
      if ((this.famCounts[f] ?? 0) === 0) {
        continue;
      }
      const center = (CY_X[f] ?? 0) * px + (CY_Y[f] ?? 0) * py;
      const baseLine = this.famBase[f] ?? 0;
      const minOff = this.famMin[f] ?? 0;
      const lo = Math.max(minOff, Math.ceil(center - TRACK_CLEARANCE_U - EPS));
      const hi = Math.min(this.famMax[f] ?? -1, Math.floor(center + TRACK_CLEARANCE_U + EPS));
      for (let off = lo; off <= hi; off += 1) {
        const line = baseLine + (off - minOff);
        if ((this.lineCounts[line] ?? 0) === 0) {
          continue;
        }
        for (const e of this.segmentsByLine[line] ?? []) {
          if (pointToSegDistSq(px, py, e) < TRACK_LIM_SQ) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Returns true if a crossing at `sCross` along `(line, sFrom..sTo)` overlaps another crossing within `8 px`.
   * @param line - Line index.
   * @param sFrom - Run start arc-length.
   * @param sTo - Run end arc-length.
   * @param sCross - Crossing coordinate on `line`.
   * @returns True if two or more crossings fall within hop separation around `sCross`.
   */
  hopOverlaps(line: number, sFrom: number, sTo: number, sCross: number): boolean {
    return this.countNearCrossings(line, Math.min(sFrom, sTo), Math.max(sFrom, sTo), [sCross, NONE]) >= HALF_DIVISOR;
  }

  /**
   * Returns all conflicting vertices and conflicting occupied route IDs along `vertices`.
   * @param vertices - Route vertex sequence.
   * @returns Summary of conflicting vertices and route IDs.
   */
  conflictsOf(vertices: readonly number[]): ConflictSummary {
    const runs = this.extractRuns(vertices);
    const conflictVerts: number[] = [];
    const routes = new Set<number>();
    const store = { grid: this.grid, lineCounts: this.lineCounts, segmentsByLine: this.segmentsByLine };
    for (const run of runs) {
      this.evalStep(run.line, run.s0, run.s1, FLAG_START_BEND | FLAG_END_PORT);
      let hopBad = false;
      for (let k = 0; k < this.stepCrossings && !hopBad; k += 1) {
        hopBad = this.hopOverlaps(run.line, run.s0, run.s1, this.crossBuf[k] ?? 0);
      }
      if (this.stepConflicts > 0 || hopBad) {
        for (let vi = run.startIdx; vi <= run.endIdx; vi += 1) {
          const vertex = vertices[vi];
          if (vertex !== undefined) {
            conflictVerts.push(vertex);
          }
        }
        collectRunConflictRoutes(store, run, routes);
      }
    }
    for (let vi = 1; vi + 1 < vertices.length; vi += 1) {
      const vertex = vertices[vi];
      if (vertex !== undefined && this.grid.owner[vertex] === NONE && this.pointConflicts(vertex)) {
        conflictVerts.push(vertex);
      }
    }

    return { routes: [...routes], vertices: conflictVerts };
  }

  /**
   * Counts exact interior crossings along all straight runs of `vertices` against currently occupied routes.
   * @param vertices - Route vertex sequence.
   * @returns Crossing count.
   */
  crossingsOf(vertices: readonly number[]): number {
    return collectStrictCrossings({ grid: this.grid, lineCounts: this.lineCounts, segmentsByLine: this.segmentsByLine }, this.extractRuns(vertices));
  }

  /**
   * Returns deduplicated IDs of occupied routes crossing `vertices`, excluding `selfIndex`.
   * @param vertices - Route vertex sequence.
   * @param selfIndex - Route ID to exclude.
   * @returns Crossing partner route IDs.
   */
  crossingRoutesOf(vertices: readonly number[], selfIndex: number): readonly number[] {
    return collectPartnerRoutes({ grid: this.grid, lineCounts: this.lineCounts, segmentsByLine: this.segmentsByLine }, this.extractRuns(vertices), { crossOnly: true, reach: 0, selfIndex });
  }

  /**
   * Returns deduplicated IDs of occupied routes passing within local corridor reach of `vertices`.
   * @param vertices - Route vertex sequence.
   * @param selfIndex - Route ID to exclude.
   * @returns Nearby route IDs.
   */
  adjacentRoutesOf(vertices: readonly number[], selfIndex: number): readonly number[] {
    return collectPartnerRoutes({ grid: this.grid, lineCounts: this.lineCounts, segmentsByLine: this.segmentsByLine }, this.extractRuns(vertices), { crossOnly: false, reach: ADJACENT_REACH_U, selfIndex });
  }

  private removeRun(line: number, id: number, sLo: number, sHi: number): boolean {
    const bucket = this.segmentsByLine[line];
    if (!bucket) {
      return false;
    }
    for (let index = bucket.length - 1; index >= 0; index -= 1) {
      const entry = bucket[index];
      if (entry?.id === id && Math.abs(entry.sLo - sLo) < EPS && Math.abs(entry.sHi - sHi) < EPS) {
        const last = bucket.pop();
        if (last !== undefined && index < bucket.length) {
          bucket[index] = last;
        }
        this.lineCounts[line] = Math.max(0, (this.lineCounts[line] ?? 1) - 1);
        const f = this.grid.lineFamily[line] ?? FAM_H;
        this.famCounts[f] = Math.max(0, (this.famCounts[f] ?? 1) - 1);
        this.totalSegments = Math.max(0, this.totalSegments - 1);

        return true;
      }
    }

    return false;
  }

  private scanOtherLineStep(list: readonly OccupiedSeg[], otherLine: number, excludeLine: number): void {
    const { margin, maxDist, sL, sO, x, y } = this.scan;
    const { seg } = this;
    let nearBox: boolean | undefined;
    for (const e of list) {
      if (sO <= e.sLo + margin - EPS || sO >= e.sHi - margin + EPS) {
        if (sO >= e.sLo - maxDist && sO <= e.sHi + maxDist && this.segCloserThanTrack(e)) {
          this.stepConflicts += 1;
        }
        continue;
      }
      const endHit = (seg.startBend && pointToSegDistSq(seg.x0, seg.y0, e) < TRACK_LIM_SQ) || (seg.endPort && pointToSegDistSq(seg.x1, seg.y1, e) < TRACK_LIM_SQ);
      if (endHit) {
        this.stepConflicts += 1;
        continue;
      }
      const crossed = seg.forward ? seg.sFrom + EPS < sL && sL <= seg.sTo + EPS : seg.sTo - EPS <= sL && sL < seg.sFrom - EPS;
      if (!crossed) {
        continue;
      }
      nearBox ??= this.pointNearAnyBox(x, y);
      if (nearBox || this.countNearCrossings(otherLine, e.sLo, e.sHi, [sO, excludeLine]) > 0) {
        this.stepConflicts += 1;
        continue;
      }
      if (this.stepCrossings < this.crossBuf.length) {
        this.crossBuf[this.stepCrossings] = sL;
        this.stepCrossings += 1;
      }
    }
  }

  private segCloserThanTrack(e: OccupiedSeg): boolean {
    const { x0, x1, y0, y1 } = this.seg;
    if (
      Math.max(e.x0, e.x1) < Math.min(x0, x1) - TRACK_CLEARANCE_U ||
      Math.min(e.x0, e.x1) > Math.max(x0, x1) + TRACK_CLEARANCE_U ||
      Math.max(e.y0, e.y1) < Math.min(y0, y1) - TRACK_CLEARANCE_U ||
      Math.min(e.y0, e.y1) > Math.max(y0, y1) + TRACK_CLEARANCE_U
    ) {
      return false;
    }
    const abx = x1 - x0;
    const aby = y1 - y0;
    const c1 = abx * (e.y0 - y0) - aby * (e.x0 - x0);
    const c2 = abx * (e.y1 - y0) - aby * (e.x1 - x0);
    const cOpp = (c1 > SNAP_EPS && c2 < -SNAP_EPS) || (c1 < -SNAP_EPS && c2 > SNAP_EPS);
    if (cOpp) {
      const edx = e.x1 - e.x0;
      const edy = e.y1 - e.y0;
      const d1 = edx * (y0 - e.y0) - edy * (x0 - e.x0);
      const d2 = edx * (y1 - e.y0) - edy * (x1 - e.x0);
      if ((d1 > SNAP_EPS && d2 < -SNAP_EPS) || (d1 < -SNAP_EPS && d2 > SNAP_EPS)) {
        return true;
      }
    }
    if (pointToSegDistSq(x0, y0, e) < TRACK_LIM_SQ || pointToSegDistSq(x1, y1, e) < TRACK_LIM_SQ) {
      return true;
    }

    return pointToSegDistSq(e.x0, e.y0, this.seg) < TRACK_LIM_SQ || pointToSegDistSq(e.x1, e.y1, this.seg) < TRACK_LIM_SQ;
  }

  private checkLocalHopOverlaps(): void {
    for (let i = 0; i < this.stepCrossings; i += 1) {
      const si = this.crossBuf[i] ?? 0;
      for (let j = i + 1; j < this.stepCrossings; j += 1) {
        if (Math.abs(si - (this.crossBuf[j] ?? 0)) < HOP_CLEAR_U - EPS) {
          this.stepConflicts += 1;

          return;
        }
      }
    }
  }

  private countNearCrossings(line: number, sLo: number, sHi: number, opts: readonly [number, number]): number {
    const [sCross, excludeLine] = opts;
    const f = this.grid.lineFamily[line] ?? FAM_H;
    const off = this.grid.lineOffset[line] ?? 0;
    const cLo = Math.max(sLo - EPS, sCross - HOP_CLEAR_U + EPS);
    const cHi = Math.min(sHi + EPS, sCross + HOP_CLEAR_U - EPS);
    if (cLo > cHi) {
      return 0;
    }
    let hits = 0;
    for (let otherFamily = 0; otherFamily < LINES; otherFamily += 1) {
      if (otherFamily === f) {
        continue;
      }
      const pair = (f << HALF_DIVISOR) | otherFamily;
      const a = INT_A[pair] ?? 0;
      const invB = INT_INV_B[pair] ?? 0;
      const v0 = (cLo - a * off) * invB;
      const v1 = (cHi - a * off) * invB;
      const lo = Math.max(this.famMin[otherFamily] ?? 0, Math.ceil(Math.min(v0, v1) - EPS));
      const hi = Math.min(this.famMax[otherFamily] ?? -1, Math.floor(Math.max(v0, v1) + EPS));
      const baseLine = this.famBase[otherFamily] ?? 0;
      const minOff = this.famMin[otherFamily] ?? 0;
      const margin = ((otherFamily ^ f) & 1) === 0 ? TRACK_CLEARANCE_U : CROSS_REACH_U;
      const revPair = (otherFamily << HALF_DIVISOR) | f;
      for (let o = lo; o <= hi; o += 1) {
        const otherLine = baseLine + (o - minOff);
        if (otherLine === excludeLine || (this.lineCounts[otherLine] ?? 0) === 0) {
          continue;
        }
        const sL = a * off + (INT_B[pair] ?? 0) * o;
        if (Math.abs(sL - sCross) >= HOP_CLEAR_U - EPS || sL < sLo - EPS || sL > sHi + EPS) {
          continue;
        }
        const sO = (INT_A[revPair] ?? 0) * o + (INT_B[revPair] ?? 0) * off;
        for (const e of this.segmentsByLine[otherLine] ?? []) {
          if (sO > e.sLo + margin - EPS && sO < e.sHi - margin + EPS) {
            hits += 1;
          }
        }
      }
    }

    return hits;
  }

  private findSegmentOnLine(line: number, sVal: number): number {
    const { lineS, lineStart } = this.grid;
    let lo = lineStart[line] ?? 0;
    let hi = (lineStart[line + 1] ?? lo) - 1;
    if (hi <= lo || sVal <= (lineS[lo] ?? 0) + EPS || sVal >= (lineS[hi] ?? 0) - EPS) {
      return NONE;
    }
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / HALF_DIVISOR);
      if ((lineS[mid] ?? 0) <= sVal) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    return sVal > (lineS[lo] ?? 0) + EPS && sVal < (lineS[lo + 1] ?? 0) - EPS ? lo : NONE;
  }

  private updatePerpRunMasks(run: GridRun, sign: number): void {
    const { lineFamily, lineOffset } = this.grid;
    const sLo = Math.min(run.s0, run.s1);
    const sHi = Math.max(run.s0, run.s1);
    const f = lineFamily[run.line] ?? FAM_H;
    const off = lineOffset[run.line] ?? 0;
    const pf = f ^ HALF_DIVISOR;
    const oNeg = f === FAM_DM;
    const sO = f === FAM_DP ? -off : off;
    const oLo = Math.max(this.famMin[pf] ?? 0, Math.ceil((oNeg ? -sHi : sLo) - EPS));
    const oHi = Math.min(this.famMax[pf] ?? -1, Math.floor((oNeg ? -sLo : sHi) + EPS));
    const baseLine = this.famBase[pf] ?? 0;
    const minOff = this.famMin[pf] ?? 0;
    const pxO = PX_OFF[f] ?? 0;
    const pxS = PX_S[f] ?? 0;
    const pyO = PY_OFF[f] ?? 0;
    const pyS = PY_S[f] ?? 0;
    const tcLo = sLo + TRACK_CLEARANCE_U - EPS;
    const tcLoStrict = sLo + TRACK_CLEARANCE_U + EPS;
    const tcHi = sHi - TRACK_CLEARANCE_U + EPS;
    const tcHiStrict = sHi - TRACK_CLEARANCE_U - EPS;
    for (let o = oLo; o <= oHi; o += 1) {
      const sL = oNeg ? -o : o;
      if (sL < sLo - EPS || sL > sHi + EPS) {
        continue;
      }
      const si = this.findSegmentOnLine(baseLine + (o - minOff), sO);
      if (si === NONE) {
        continue;
      }
      if (sL <= tcLo || sL >= tcHi) {
        this.segBlock[si] = (this.segBlock[si] ?? 0) + sign;
      } else if (sL >= tcLoStrict && sL <= tcHiStrict) {
        if (this.pointNearAnyBox(pxO * off + pxS * sL, pyO * off + pyS * sL)) {
          this.segBlock[si] = (this.segBlock[si] ?? 0) + sign;
        } else {
          this.segCross[si] = (this.segCross[si] ?? 0) + sign;
        }
      }
    }
  }

  private updateCellOcc(run: GridRun, sign: number): void {
    const { cols, lineFamily, lineOffset, rows } = this.grid;
    const { cellOcc } = this;
    const f = lineFamily[run.line] ?? FAM_H;
    const off = lineOffset[run.line] ?? 0;
    const sLo = Math.min(run.s0, run.s1);
    const sHi = Math.max(run.s0, run.s1);
    const addRect = (gx0: number, gx1: number, gy0: number, gy1: number): void => {
      const x0 = Math.max(0, gx0);
      const x1 = Math.min(cols - 1, gx1);
      const y0 = Math.max(0, gy0);
      const y1 = Math.min(rows - 1, gy1);
      for (let gy = y0; gy <= y1; gy += 1) {
        const rowBase = gy * cols;
        for (let gx = x0; gx <= x1; gx += 1) {
          const idx = rowBase + gx;
          cellOcc[idx] = (cellOcc[idx] ?? 0) + sign;
        }
      }
    };
    if (f === FAM_H) {
      addRect(Math.floor(sLo) - CELL_PAD, Math.floor(sHi) + CELL_PAD, off - CELL_PAD, off + CELL_PAD);

      return;
    }
    if (f === FAM_V) {
      addRect(off - CELL_PAD, off + CELL_PAD, Math.floor(sLo) - CELL_PAD, Math.floor(sHi) + CELL_PAD);

      return;
    }
    const d = off * SQRT2;
    const posSlope = f === FAM_DP;
    const yStart = (posSlope ? -off + sLo : off + sLo) * INV_SQRT2;
    const yEnd = (posSlope ? -off + sHi : off + sHi) * INV_SQRT2;
    const gyMin = Math.max(0, Math.floor(yStart) - CELL_PAD);
    const gyMax = Math.min(rows - 1, Math.floor(yEnd) + CELL_PAD);
    for (let gy = gyMin; gy <= gyMax; gy += 1) {
      const tLo = Math.max(yStart, gy - CELL_PAD);
      const tHi = Math.min(yEnd, gy + CELL_PAD + 1);
      if (tLo > tHi) {
        continue;
      }
      const gx0 = Math.max(0, Math.floor(posSlope ? tLo + d : d - tHi) - CELL_PAD);
      const gx1 = Math.min(cols - 1, Math.floor(posSlope ? tHi + d : d - tLo) + CELL_PAD);
      const rowBase = gy * cols;
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const idx = rowBase + gx;
        cellOcc[idx] = (cellOcc[idx] ?? 0) + sign;
      }
    }
  }

  private updateRunMasks(run: GridRun, sign: number): void {
    const { lineS, lineStart, lineVerts, vx, vy } = this.grid;
    const lStart = lineStart[run.line] ?? 0;
    const lEnd = lineStart[run.line + 1] ?? lStart;
    const sLo = Math.min(run.s0, run.s1);
    const sHi = Math.max(run.s0, run.s1);
    const pLo = Math.min(run.pos0, run.pos1);
    const pHi = Math.max(run.pos0, run.pos1);
    const padLo = sLo - TRACK_CLEARANCE_U + EPS;
    const padHi = sHi + TRACK_CLEARANCE_U - EPS;
    let loIdx = pLo;
    while (loIdx > lStart && (lineS[loIdx] ?? 0) > padLo) {
      loIdx -= 1;
    }
    let hiIdx = pHi;
    while (hiIdx + 1 < lEnd && (lineS[hiIdx] ?? 0) < padHi) {
      hiIdx += 1;
    }
    for (let p = loIdx; p < hiIdx; p += 1) {
      if ((lineS[p] ?? 0) < padHi && (lineS[p + 1] ?? 0) > padLo) {
        this.segOcc[p] = (this.segOcc[p] ?? 0) + sign;
      }
    }
    const vertLo = sLo + TRACK_CLEARANCE_U - EPS;
    const vertLoStrict = sLo + TRACK_CLEARANCE_U + EPS;
    const vertHi = sHi - TRACK_CLEARANCE_U + EPS;
    const vertHiStrict = sHi - TRACK_CLEARANCE_U - EPS;
    for (let p = pLo; p <= pHi; p += 1) {
      const v = lineVerts[p] ?? 0;
      this.vertOcc[v] = (this.vertOcc[v] ?? 0) + sign;
      const sp = lineS[p] ?? 0;
      if (sp <= vertLo || sp >= vertHi) {
        this.vertBlock[v] = (this.vertBlock[v] ?? 0) + sign;
      } else if (sp >= vertLoStrict && sp <= vertHiStrict) {
        if (this.pointNearAnyBox(vx[v] ?? 0, vy[v] ?? 0)) {
          this.vertBlock[v] = (this.vertBlock[v] ?? 0) + sign;
        } else {
          this.vertCross[v] = (this.vertCross[v] ?? 0) + sign;
        }
      }
    }
    this.updatePerpRunMasks(run, sign);
    this.updateCellOcc(run, sign);
  }

  private extractRuns(vertices: readonly number[]): readonly GridRun[] {
    if (vertices.length < HALF_DIVISOR) {
      return [];
    }
    const { lineS } = this.grid;
    const runs: GridRun[] = [];
    let index = 0;
    while (index + 1 < vertices.length) {
      const startV = vertices[index];
      const nextV = vertices[index + 1];
      if (startV === undefined || nextV === undefined) {
        break;
      }
      const dir = directionOf(this.grid, startV, nextV);
      if (dir === NONE) {
        index += 1;
        continue;
      }
      const [line, pos0] = this.vertexLineAndPos(startV, dir & FAM_MASK);
      if (line === NONE) {
        index += 1;
        continue;
      }
      let endIdx = index + 1;
      while (endIdx + 1 < vertices.length) {
        const u = vertices[endIdx];
        const w = vertices[endIdx + 1];
        if (u === undefined || w === undefined || directionOf(this.grid, u, w) !== dir) {
          break;
        }
        endIdx += 1;
      }
      const [, pos1] = this.vertexLineAndPos(vertices[endIdx] ?? nextV, dir & FAM_MASK);
      runs.push({ endIdx, line, pos0, pos1, s0: lineS[pos0] ?? 0, s1: lineS[pos1] ?? 0, startIdx: index });
      index = endIdx;
    }

    return runs;
  }

  private vertexLineAndPos(vertex: number, family: number): readonly [number, number] {
    const { extraLines, hasExtra, lineFamily, vLineA, vLineB, vPosA, vPosB } = this.grid;
    const lineA = vLineA[vertex] ?? NONE;
    if (lineA !== NONE && lineFamily[lineA] === family) {
      return [lineA, vPosA[vertex] ?? 0];
    }
    const lineB = vLineB[vertex] ?? NONE;
    if (lineB !== NONE && lineFamily[lineB] === family) {
      return [lineB, vPosB[vertex] ?? 0];
    }
    if ((hasExtra[vertex] ?? 0) !== 0) {
      for (let ei = 0, extra = extraLines.get(vertex) ?? []; ei < extra.length; ei += EXTRA_PAIR_STRIDE) {
        const line = extra[ei] ?? NONE;
        if (line !== NONE && lineFamily[line] === family) {
          return [line, extra[ei + 1] ?? 0];
        }
      }
    }

    return [NONE, 0];
  }
}

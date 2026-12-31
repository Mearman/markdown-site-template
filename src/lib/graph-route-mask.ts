import type { Grid } from './graph-route-grid';

/* 256-bit mask over a 16x16 grid partitioning for incremental change tracking across rerouting passes. */

const TILE_GRID = 16;
const TILE_SHIFT = 4;
const TILE_WORDS = 8;
const WORD_SHIFT = 5;
const WORD_MASK = 31;

/** A 256-bit mask over a 16x16 grid partitioning for incremental change tracking. */
export class TileMask {
  readonly words = new Uint32Array(TILE_WORDS);

  clear(): void {
    this.words.fill(0);
  }

  mark(word: number, bit: number): void {
    const { words } = this;
    words[word] = (words[word] ?? 0) | bit;
  }

  add(other: TileMask): void {
    const { words } = this;
    const source = other.words;
    for (let index = 0; index < TILE_WORDS; index += 1) {
      words[index] = (words[index] ?? 0) | (source[index] ?? 0);
    }
  }

  overlaps(other: TileMask): boolean {
    const a = this.words;
    const b = other.words;
    for (let index = 0; index < TILE_WORDS; index += 1) {
      if (((a[index] ?? 0) & (b[index] ?? 0)) !== 0) {
        return true;
      }
    }

    return false;
  }

  clone(): TileMask {
    const copy = new TileMask();
    copy.words.set(this.words);

    return copy;
  }
}

function markTileBox(mask: TileMask, bounds: { readonly maxTileX: number; readonly maxTileY: number; readonly minTileX: number; readonly minTileY: number }): void {
  const { maxTileX, maxTileY, minTileX, minTileY } = bounds;
  for (let tileY = minTileY; tileY <= maxTileY; tileY += 1) {
    const rowBase = tileY << TILE_SHIFT;
    for (let tileX = minTileX; tileX <= maxTileX; tileX += 1) {
      const bit = rowBase | tileX;
      mask.mark(bit >>> WORD_SHIFT, 1 << (bit & WORD_MASK));
    }
  }
}

/** Builds a tile mask covering every segment step in `vertices` plus a 1-cell border so neighbouring changes overlap it. */
export function pathMask(grid: Grid, vertices: readonly number[]): TileMask {
  const mask = new TileMask();
  const { cols, rows, vx, vy } = grid;
  const divX = Math.max(1, Math.ceil(cols / TILE_GRID));
  const divY = Math.max(1, Math.ceil(rows / TILE_GRID));
  const markCell = (cx: number, cy: number): void => {
    const minTileX = cx > 0 ? Math.floor((cx - 1) / divX) : 0;
    const maxTileX = cx + 1 < cols ? Math.floor((cx + 1) / divX) : Math.floor(cx / divX);
    const minTileY = cy > 0 ? Math.floor((cy - 1) / divY) : 0;
    const maxTileY = cy + 1 < rows ? Math.floor((cy + 1) / divY) : Math.floor(cy / divY);
    markTileBox(mask, { maxTileX, maxTileY, minTileX, minTileY });
  };
  for (let index = 0; index < vertices.length; index += 1) {
    const u = vertices[index];
    if (u === undefined) {
      continue;
    }
    const x0 = vx[u] ?? 0;
    const y0 = vy[u] ?? 0;
    markCell(Math.min(cols - 1, Math.max(0, Math.floor(x0))), Math.min(rows - 1, Math.max(0, Math.floor(y0))));
    const w = vertices[index + 1];
    if (w === undefined) {
      continue;
    }
    const dx = (vx[w] ?? 0) - x0;
    const dy = (vy[w] ?? 0) - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      markCell(Math.min(cols - 1, Math.max(0, Math.floor(x0 + t * dx))), Math.min(rows - 1, Math.max(0, Math.floor(y0 + t * dy))));
    }
  }

  return mask;
}

/** True when any recorded change from `since` onwards overlaps `mask`. */
export function maskDirty(changes: readonly TileMask[], since: number, mask: TileMask): boolean {
  for (let index = since; index < changes.length; index += 1) {
    const changed = changes[index];
    if (changed !== undefined && mask.overlaps(changed)) {
      return true;
    }
  }

  return false;
}

/** Builds per-vertex tile word and bit lookup arrays matching `TileMask`. */
export function buildTileLookup(grid: Grid): { readonly tileBit: Uint32Array; readonly tileWord: Uint8Array } {
  const { cols, rows, vertexCount, vx, vy } = grid;
  const divX = Math.max(1, Math.ceil(cols / TILE_GRID));
  const divY = Math.max(1, Math.ceil(rows / TILE_GRID));
  const tileWord = new Uint8Array(vertexCount);
  const tileBit = new Uint32Array(vertexCount);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(vx[vertex] ?? 0)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(vy[vertex] ?? 0)));
    const bit = (Math.floor(cy / divY) << TILE_SHIFT) | Math.floor(cx / divX);
    tileWord[vertex] = bit >>> WORD_SHIFT;
    tileBit[vertex] = 1 << (bit & WORD_MASK);
  }

  return { tileBit, tileWord };
}

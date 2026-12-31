import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { search } from './graph-route-search';
import type { Path, Search } from './graph-route-search';
import type { Rect } from './routing';

/* Work in progress lives separately from the checked, complete graph. */
export type RouteStep = 'position' | 'layout' | 'routing' | 'search' | 'ray';
export type StepListener = (step: RouteStep, reused: boolean) => void;

const envelope = z.object({ checksum: z.string(), result: z.unknown() });
const SHARD_LENGTH = 2;

/** Hash a particular step's inputs or its stored result. */
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** Write the finished file alongside its destination so rename is atomic. */
export function writeAtomically(file: string, data: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, data);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Read a checkpoint only if it is complete and belongs to this key. */
function readStep<T>(file: string, key: string, schema: z.ZodType<T>): T | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    const stored = envelope.safeParse(JSON.parse(text));
    if (stored.success && stored.data.checksum === digest([key, stored.data.result])) {
      const value = schema.safeParse(stored.data.result);

      return value.success ? value.data : undefined;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }

  return undefined;
}

/** Persist each completed step before the next one starts. */
export function stepCache(directory: string, listener?: StepListener) {
  return <T>(step: RouteStep, inputs: unknown, schema: z.ZodType<T>, run: () => T): T => {
    const key = digest([step, inputs]);
    const folder = join(directory, 'steps', step, key.slice(0, SHARD_LENGTH));
    const file = join(folder, `${key}.json`);
    const stored = readStep(file, key, schema);
    if (stored !== undefined) {
      listener?.(step, true);

      return stored;
    }

    const result = run();
    mkdirSync(folder, { recursive: true });
    writeAtomically(file, JSON.stringify({ checksum: digest([key, result]), result }));
    listener?.(step, false);

    return result;
  };
}

const pathSchema: z.ZodType<Path> = z.object({
  conflicts: z.number(),
  crossings: z.number(),
  length: z.number(),
  turning: z.number(),
  vertices: z.array(z.int().nonnegative()),
});
const savedSearch = z.object({
  expanded: z.int().nonnegative(),
  mask: z.array(z.uint32()),
  path: pathSchema.nullable(),
});

interface Track extends Rect {
  readonly key: string;
}

/* A path going d steps outside the rectangle of both endpoints spends
   at least 2d steps getting there and back. Include two more pitches for
   track clearance and the checks on neighbouring crossing arcs. */
const TRACK_MARGIN = 2;
function reachable({ from, grid, limit, to }: Search): Rect {
  const a = grid.boxes[from];
  const b = grid.boxes[to];
  if (!a || !b || limit === undefined) {
    return { bottom: grid.rows, left: 0, right: grid.cols, top: 0 };
  }
  const pad = limit / 2 + TRACK_MARGIN;

  return {
    bottom: Math.max(a.bottom, b.bottom) + pad,
    left: Math.min(a.left, b.left) - pad,
    right: Math.max(a.right, b.right) + pad,
    top: Math.min(a.top, b.top) - pad,
  };
}

/**
 * Vertex indices are meaningful only on the same ordered, snapped grid.
 * A free search reads occupied tracks, never job IDs or displacement history.
 * Preserve its dependency mask even when it found no path: the next improvement
 * pass uses that mask to decide which searches it can skip.
 */
export function checkpointSearch(geometry: string, memo: ReturnType<typeof stepCache>): typeof search {
  const tracks = new WeakMap<readonly number[], Track>();

  return (input) => {
    const { counter, force, from, grid, limit, maxCrossings, maxScore, occupancy, scratch, to, weights } = input;
    if (force) {
      return search(input);
    }
    const bounds = reachable(input);
    const active: string[] = [];
    for (const vertices of occupancy.occupiedPaths.values()) {
      let track = tracks.get(vertices);
      if (!track) {
        const xs = vertices.map((v) => grid.vx[v] ?? 0);
        const ys = vertices.map((v) => grid.vy[v] ?? 0);
        track = { bottom: Math.max(...ys), key: digest(vertices), left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys) };
        tracks.set(vertices, track);
      }
      if (track.right >= bounds.left && track.left <= bounds.right && track.top <= bounds.bottom && track.bottom >= bounds.top) {
        active.push(track.key);
      }
    }

    const inputs = [geometry, grid.left, grid.top, grid.cols, grid.rows, from, to, limit, maxCrossings, maxScore, weights, active.sort()];
    const before = counter.expanded;
    const result = memo('search', inputs, savedSearch, () => {
      const path = search(input);

      return { expanded: counter.expanded - before, mask: [...scratch.mask.words], path: path ?? null };
    });
    counter.expanded = before + result.expanded;
    scratch.mask.words.set(result.mask);

    return result.path ?? undefined;
  };
}

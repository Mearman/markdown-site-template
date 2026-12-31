import * as z from 'zod/mini';

import type { GraphGeometry } from './graph-drawing-view';
import { GRID_PITCH } from './graph-route-grid';

/* Two slots bound storage regardless of graph history. A partial write can
   never replace the last complete drawing. Only structured geometry goes to
   disk. Links, labels and kinds always come from the current public graph. */
const DATABASE = 'site-graph';
const TABLE = 'layout';
// Discard the old, spread-out hub placements without upgrading the database.
const VERSION = 2;
const HEX = 16;
const TIMEOUT_MS = 1000;
const MAX_BYTES = 4_000_000;
const ENCODING = `layout-${String(VERSION)}-pitch-${String(GRID_PITCH)}`;
const envelope = z.object({ checksum: z.string(), data: z.string().check(z.maxLength(MAX_BYTES)), version: z.literal(ENCODING) });
const point = z.object({ x: z.number().check(z.nonnegative()), y: z.number().check(z.nonnegative()) });
const box = z.extend(point, { height: z.number().check(z.positive()), id: z.string(), width: z.number().check(z.positive()) });
const group = z.extend(box, {
  headerHeight: z.number().check(z.positive()), headerWidth: z.number().check(z.positive()), node: z.exactOptional(z.string()), nodes: z.array(z.string()),
  parent: z.exactOptional(z.string()), subgraphs: z.array(z.string()),
});
const geometry: z.ZodMiniType<GraphGeometry> = z.object({
  bounds: z.object({ bottom: z.number().check(z.positive()), left: z.literal(0), right: z.number().check(z.positive()), top: z.literal(0) }),
  edges: z.array(z.object({ from: z.string(), points: z.array(point).check(z.minLength(2)), to: z.string() })),
  nodes: z.array(box),
  subgraphs: z.array(group),
});

type Checkpoint = z.infer<typeof envelope>;
type Slot = 'complete' | 'partial';

export interface GraphStore {
  readonly read: () => Promise<readonly unknown[]>;
  readonly write: (slot: Slot, record: Readonly<Checkpoint>) => Promise<void>;
  readonly close: () => void;
}

/* Check accidental changes before parsing the payload. The caller also
   checks the boxes and paths against the new graph and routing rules. */
async function checksum(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

  return Array.from(digest, (byte) => byte.toString(HEX).padStart(2, '0')).join('');
}

async function* recover(value: unknown): AsyncGenerator<GraphGeometry> {
  try {
    const parsed = envelope.safeParse(value);
    if (parsed.success && parsed.data.checksum === await checksum(parsed.data.data)) {
      yield geometry.parse(JSON.parse(parsed.data.data));
    }
  } catch {
    // One broken record must not prevent reading the other slot.
  }
}

/**
 * Load the last complete layout first. A warm hit avoids hashing, parsing
 * and verifying a superseded partial record. Disabled storage is a miss.
 * @param store - The optional per-origin store.
 * @returns Well-formed, versioned snapshots awaiting graph-specific checks.
 */
export async function* readLayouts(store: GraphStore | undefined): AsyncGenerator<GraphGeometry> {
  if (!store) {
    return;
  }
  try {
    for (const record of await store.read()) {
      yield* recover(record);
    }
  } catch {
    // A refused read leaves the server drawing or a fresh layout available.
  }
}

/**
 * Persist a complete routing prefix. A full or closed database only disables
 * subsequent writes in this run.
 * @param store - The optional per-origin store.
 * @param slot - Keep work in progress separate from the complete layout.
 * @param layout - A placement with as many whole routes as are ready.
 * @returns Whether this snapshot committed.
 */
export async function saveLayout(store: GraphStore, slot: Slot, layout: GraphGeometry): Promise<boolean> {
  try {
    const data = JSON.stringify(layout);
    if (data.length > MAX_BYTES) {
      return false;
    }
    await store.write(slot, { checksum: await checksum(data), data, version: ENCODING });

    return true;
  } catch {
    return false;
  }
}

/* Resolve only at transaction completion. A successful put can still be
   rolled back, for example when the origin runs out of space. */
async function transaction<T>(db: IDBDatabase, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TABLE, mode);
    const request = operation(tx.objectStore(TABLE));
    const timeout = setTimeout(() => {
      reject(new Error('graph storage timed out'));
      try {
        tx.abort();
      } catch {
        // The commit may already have finished while the event was queued.
      }
    }, TIMEOUT_MS);
    tx.onabort = () => {
      clearTimeout(timeout);
      reject(tx.error ?? new Error('graph storage aborted'));
    };
    tx.oncomplete = () => {
      clearTimeout(timeout);
      resolve(request.result);
    };
  });
}

function connected(db: IDBDatabase): GraphStore {
  db.addEventListener('versionchange', () => {
    db.close();
  });

  return {
    close: () => { db.close(); },
    read: async () => transaction<unknown[]>(db, 'readonly', (table) => table.getAll(undefined, 2)),
    write: async (slot, record) => {
      await transaction(db, 'readwrite', (table) => table.put(record, slot));
    },
  };
}

/**
 * Open the browser's optional layout store. Blocked upgrades, missing APIs
 * and private browsing restrictions must not hold up layout.
 * @returns A store to close when the worker finishes, or undefined.
 */
export async function openGraphStore(): Promise<GraphStore | undefined> {
  try {
    return await new Promise<GraphStore | undefined>((resolve) => {
      const request = indexedDB.open(DATABASE, 1);
      let abandoned = false;
      const abandon = (): void => {
        abandoned = true;
        resolve(undefined);
      };
      const timeout = setTimeout(abandon, TIMEOUT_MS);
      const unavailable = (): void => {
        clearTimeout(timeout);
        abandon();
      };
      request.onblocked = unavailable;
      request.onerror = unavailable;
      request.onupgradeneeded = () => {
        request.result.createObjectStore(TABLE);
      };
      request.onsuccess = () => {
        clearTimeout(timeout);
        if (abandoned || !request.result.objectStoreNames.contains(TABLE)) {
          request.result.close();
          resolve(undefined);

          return;
        }
        resolve(connected(request.result));
      };
    });
  } catch {
    return undefined;
  }
}

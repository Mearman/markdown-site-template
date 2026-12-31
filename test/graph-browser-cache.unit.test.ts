import { describe, expect, it, vi } from 'vitest';

import type { Graph } from '../src/lib/graph';
import { layoutInBrowser } from '../src/lib/graph-browser';
import { openGraphStore, readLayouts, saveLayout } from '../src/lib/graph-browser-cache';
import type { GraphStore } from '../src/lib/graph-browser-cache';
import { checkRoutes, checkSharedGrid } from '../src/lib/graph-route-check';
import { GRID_PITCH } from '../src/lib/graph-route-grid';

const chain: Graph = {
  edges: ['a', 'b', 'c'].map((from, index) => ({ from, kind: 'parent', to: 'bcd'.charAt(index) })),
  nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, kind: 'tag', label: `Original title ${id}`, url: `/tags/${id}/` })),
  subgraphs: [],
};

function memory() {
  const records = new Map<string, unknown>();
  const store: GraphStore = {
    close: () => undefined,
    read: async () => Promise.resolve([records.get('complete'), records.get('partial')]),
    write: async (key, record) => {
      records.set(key, structuredClone(record));

      return Promise.resolve();
    },
  };

  return { records, store };
}

describe('persistent browser layout', () => {
  it('reuses all geometry when only labels change, without storing display text or addresses', async () => {
    const { store, records } = memory();
    const cold = await layoutInBrowser(chain, { store });
    expect(cold.reused).toBe(0);
    expect(JSON.stringify([...records.values()])).not.toMatch(/Original title|tags\//u);
    const changed = { ...chain, nodes: chain.nodes.map((node) => ({ ...node, label: 'New', url: '/new/' })) };
    const warm = await layoutInBrowser(changed, { store });
    expect(warm.reused).toBe(chain.edges.length);
    expect(warm.geometry).toEqual(cold.geometry);
    expect(warm.source).toBe('storage');
  });

  it('resumes from a committed prefix and returns the same routes as an uninterrupted search', async () => {
    const { store } = memory();
    const controller = new AbortController();
    const save = store.write;
    let writes = 0;
    const interrupt: GraphStore = {
      ...store,
      write: async (key, record) => {
        await save(key, record);
        writes += 1;
        if (writes === 2) {
          controller.abort();
        }
      },
    };
    await expect(layoutInBrowser(chain, { batchSize: 1, signal: controller.signal, store: interrupt })).rejects.toThrow(/abort/iu);
    const resumed = await layoutInBrowser(chain, { store });
    expect(resumed.reused).toBe(1);
    expect(resumed.geometry).toEqual((await layoutInBrowser(chain)).geometry);
  });

  it('keeps existing routes for a new link and removes deleted ones', async () => {
    const { store } = memory();
    const cold = await layoutInBrowser(chain, { store });
    const added: Graph = { ...chain, edges: [...chain.edges, { from: 'a', kind: 'parent', to: 'c' }] };
    const changed = await layoutInBrowser(added, { store });
    expect(changed.reused).toBe(chain.edges.length);
    expect(changed.geometry.edges).toHaveLength(added.edges.length);
    expect(checkRoutes(changed.geometry.nodes, changed.geometry.edges)).toEqual([]);
    expect(checkSharedGrid(changed.geometry.edges, GRID_PITCH)).toEqual([]);
    const removed = await layoutInBrowser(chain, { store });
    expect(removed.geometry.edges).toEqual(cold.geometry.edges);
  });

  it('adds a free node without moving a previous node or route', async () => {
    const { store } = memory();
    const cold = await layoutInBrowser(chain, { store });
    const added: Graph = {
      ...chain,
      edges: [...chain.edges, { from: 'a', kind: 'parent', to: 'e' }],
      nodes: [...chain.nodes, { id: 'e', kind: 'tag', label: 'Extra', url: '/tags/e/' }],
    };
    const changed = await layoutInBrowser(added, { store });
    expect(changed.reused).toBe(chain.edges.length);
    expect(changed.geometry.nodes).toEqual(expect.arrayContaining([...cold.geometry.nodes]));
    expect(changed.geometry.edges).toEqual(expect.arrayContaining([...cold.geometry.edges]));
    expect(checkRoutes(changed.geometry.nodes, changed.geometry.edges)).toEqual([]);
  });

  it('persists a replacement isolate even if the counts and links are unchanged', async () => {
    const { store } = memory();
    const withIsolate = (id: string): Graph => ({
      ...chain,
      nodes: [...chain.nodes, { id, kind: 'tag', label: id, url: `/tags/${id}/` }],
    });
    await layoutInBrowser(withIsolate('old'), { store });
    const updated = await layoutInBrowser(withIsolate('new'), { store });
    expect(updated.reused).toBe(chain.edges.length);
    expect((await readLayouts(store).next()).value).toEqual(updated.geometry);
  });

  it('resumes a newer prefix while keeping the previous complete graph usable', async () => {
    const { records, store } = memory();
    const { geometry } = await layoutInBrowser(chain, { store });
    const complete = records.get('complete');
    const added: Graph = { ...chain, edges: [...chain.edges, { from: 'a', kind: 'link', to: 'c' }, { from: 'd', kind: 'link', to: 'b' }] };
    const controller = new AbortController();
    const interrupt = {
      ...store,
      write: (async (slot, data) => {
        await store.write(slot, data);
        controller.abort();
      }) satisfies GraphStore['write'],
    };
    await expect(layoutInBrowser(added, { batchSize: 1, seed: geometry, signal: controller.signal, store: interrupt })).rejects.toThrow(/abort/iu);
    expect(records.get('complete')).toBe(complete);
    const resumed = await layoutInBrowser(added, { seed: geometry, store });
    expect(resumed.source).toBe('storage');
    expect(resumed.reused).toBe(chain.edges.length + 1);
    expect(resumed.geometry).toEqual((await layoutInBrowser(added, { seed: geometry })).geometry);
  });

  it('prefers a complete server layout and still rejects an overflowing label before reuse', async () => {
    const { store } = memory();
    const { geometry } = await layoutInBrowser(chain, { store });
    const hit = await layoutInBrowser(chain, { seed: geometry, store });
    expect(hit.source).toBe('server');
    expect(hit.reused).toBe(chain.edges.length);
    const tooLong = 100;
    const overflowing = { ...chain, nodes: chain.nodes.map((node) => ({ ...node, label: 'word '.repeat(tooLong) })) };
    await expect(layoutInBrowser(overflowing, { seed: geometry, store })).rejects.toThrow(/lines/u);
  });

  it('discards stale versions, corrupt payloads and impossible geometry even with a valid checksum', async () => {
    const { store, records } = memory();
    const { geometry } = await layoutInBrowser(chain, { store });
    const previous = records.get('complete') as Record<string, unknown>;
    records.clear();
    records.set('complete', { ...previous, version: `layout-1-pitch-${String(GRID_PITCH)}` });
    expect((await layoutInBrowser(chain, { store })).source).toBe('fresh');
    records.clear();
    records.set('partial', { ...previous, data: '{}' });
    expect((await layoutInBrowser(chain, { store })).source).toBe('fresh');
    records.clear();
    await saveLayout(store, 'complete', { ...geometry, nodes: geometry.nodes.map((node) => ({ ...node, x: 0 })) });
    expect((await layoutInBrowser(chain, { store })).source).toBe('fresh');
  });

  it('works with no IndexedDB, a refused read or a quota error without retrying every batch', async () => {
    const failure = new Error('denied');
    const read = vi.fn(async () => Promise.reject(failure));
    const write = vi.fn(async () => Promise.reject(failure));
    const expected = await layoutInBrowser(chain);
    expect(await openGraphStore()).toBeUndefined();
    const result = await layoutInBrowser(chain, { batchSize: 1, store: { close: () => undefined, read, write } });
    expect(result).toEqual(expected);
    expect(read).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
  });
});

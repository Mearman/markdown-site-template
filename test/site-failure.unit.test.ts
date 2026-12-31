import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as Load from '../src/lib/load';
import { getSite } from '../src/lib/site';

/* Counts how often the site is loaded from disk; the real loader still runs. */
const loads: string[] = [];
vi.mock('../src/lib/load', async (importOriginal) => {
  const original = await importOriginal<typeof Load>();

  return {
    ...original,
    loadSources: (root: string): ReturnType<typeof original.loadSources> => {
      loads.push(root);

      return original.loadSources(root);
    },
  };
});

/* The first site load reads and analyses every file. */
const coldStartMilliseconds = 60_000;

/* How far a changed file's modification time moves, so it differs whatever the file system's timestamp resolution. */
const oneMinute = 60_000;

/* A tree whose only post has front matter the model rejects. */
const files: Readonly<Record<string, string>> = {
  'posts/2024-05-01-broken.md': '---\ntitle: Broken\npublished: true\nnot-a-field: true\n---\n# Broken\n',
};

const root = mkdtempSync(join(tmpdir(), 'site-failure-'));

beforeAll(() => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  process.env.SITE_ROOT = root;
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
  delete process.env.SITE_ROOT;
});

describe('getSite on content that fails', () => {
  it('loads and analyses the site once per process and gives every later call the same failure', () => {
    expect(() => getSite()).toThrow(/not-a-field/u);
    expect(() => getSite()).toThrow(/not-a-field/u);
    expect(() => getSite()).toThrow(/not-a-field/u);

    expect(loads).toEqual([root]);
  }, coldStartMilliseconds);

  /* The Next.js dev server asks a new worker process for a route's static params on every request until they succeed, so each request after a failure evaluates the site modules afresh; a fresh module evaluation stands in for that worker here. */
  it('gives a fresh worker of the same server the recorded failure without loading the site again', async () => {
    vi.resetModules();
    const fresh = await import('../src/lib/site');

    expect(() => fresh.getSite()).toThrow(/not-a-field/u);
    expect(loads).toEqual([root]);
  }, coldStartMilliseconds);

  it('keeps the recorded failure while a log file in the repository grows', async () => {
    writeFileSync(join(root, 'dev.log'), 'a request failed\n');
    vi.resetModules();
    const fresh = await import('../src/lib/site');

    expect(() => fresh.getSite()).toThrow(/not-a-field/u);
    expect(loads).toEqual([root]);
  }, coldStartMilliseconds);

  it('loads the site again once a file has changed', async () => {
    const later = new Date(Date.now() + oneMinute);
    utimesSync(join(root, 'posts/2024-05-01-broken.md'), later, later);
    vi.resetModules();
    const fresh = await import('../src/lib/site');

    expect(() => fresh.getSite()).toThrow(/not-a-field/u);
    expect(loads).toEqual([root, root]);
  }, coldStartMilliseconds);

  it('keeps fix suggestions in the failure a fresh worker reads back', async () => {
    rmSync(join(root, 'posts/2024-05-01-broken.md'));
    writeFileSync(join(root, 'posts/2024-05-01-early.md'), '---\ntitle: Early\npublished: true\n---\n[late](2024-06-01-late.md)\n');
    writeFileSync(join(root, 'posts/2024-06-01-late.md'), '---\ntitle: Late\npublished: true\n---\nLate.\n');
    vi.resetModules();
    const first = await import('../src/lib/site');
    expect(() => first.getSite()).toThrow(/redate this post to 2024-06-01/u);
    vi.resetModules();
    const fresh = await import('../src/lib/site');

    expect(() => fresh.getSite()).toThrow(/redate this post to 2024-06-01/u);
    expect(loads).toEqual([root, root, root]);
  }, coldStartMilliseconds);
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getSite } from '../src/lib/site';

/* The first site load reads and analyses every file and starts the renderer. */
const coldStartMilliseconds = 60_000;

const year2023 = 2023;
const references = JSON.stringify([
  { URL: 'https://papers.example/library/the-paper.pdf', id: 'the-paper', issued: { 'date-parts': [[year2023]] }, type: 'article' },
  { URL: 'https://github.com/example-owner/example-project', id: 'example-project', issued: { 'date-parts': [[year2023]] }, title: 'example-owner/example-project', type: 'software' },
]);

/* A published post that names a repository and links an external page, in a tree with no fetched titles or visibility answers, as a fresh clone has. */
const files: Readonly<Record<string, string>> = {
  'data/references.json': `${references}\n`,
  'posts/2024-05-01-linked.md': '---\ntitle: Linked\npublished: true\nrepos: [example-owner/example-project]\n---\n# Linked\n\nSee [the paper](https://papers.example/library/the-paper.pdf).\n',
};

const root = mkdtempSync(join(tmpdir(), 'site-offline-'));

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

describe('the site model with nothing fetched', () => {
  it('builds without repository visibility answers or external titles, labelling the external page by its URL', () => {
    const site = getSite();

    expect(site.graph.nodes.find((node) => node.id === 'external:https://papers.example/library/the-paper.pdf')?.label).toBe('the paper (papers.example)');
    expect(site.graph.nodes.some((node) => node.id === 'repo:example-owner/example-project')).toBe(true);
  }, coldStartMilliseconds);
});

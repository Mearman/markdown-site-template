import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { fetchedDataDirectory } from '../src/lib/load';
import { getSite } from '../src/lib/site';

/* The first site load reads and analyses every file and starts the renderer. */
const coldStartMilliseconds = 60_000;

const shortOverride = 'https://short.example/paper.pdf';
const bibTitle = 'https://bib.example/report.pdf';
const fetchedOnly = 'https://fetched.example/page';
const neither = 'https://neither.example/notes/field-guide.html';

const year2023 = 2023;
const references = JSON.stringify([
  { URL: shortOverride, id: 'zero', issued: { 'date-parts': [[year2023]] }, title: 'Long Citation Title', 'title-short': 'Short Graph Title', type: 'webpage' },
  { URL: bibTitle, id: 'one', issued: { 'date-parts': [[year2023]] }, title: 'The Bibliography Title', type: 'webpage' },
  { URL: fetchedOnly, id: 'two', issued: { 'date-parts': [[year2023]] }, type: 'webpage' },
  { URL: neither, id: 'three', issued: { 'date-parts': [[year2023]] }, type: 'webpage' },
]);

/* A published post linking four external pages: title-short + title + fetched, title + fetched, fetched only, and untitled. */
const files: Readonly<Record<string, string>> = {
  'data/references.json': `${references}\n`,
  'posts/2024-05-01-links.md': `---\ntitle: Links\npublished: true\n---\n# Links\n\n[Zero](${shortOverride}), [one](${bibTitle}), [two](${fetchedOnly}) and [three](${neither}).\n`,
  [`${fetchedDataDirectory}/external-titles.json`]: `${JSON.stringify({ [bibTitle]: 'A Fetched Title That Loses', [fetchedOnly]: 'The Fetched Title', [shortOverride]: 'Another Fetched Title That Loses' })}\n`,
};

const root = mkdtempSync(join(tmpdir(), 'external-titles-'));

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

describe('external page titles', () => {
  it('takes title-short, then title from references.json, then the fetched cache, then a label made from the URL', () => {
    const labels = new Map(getSite().graph.nodes.map((node) => [node.id, node.label]));

    expect(labels.get(`external:${shortOverride}`)).toBe('Short Graph Title');
    expect(labels.get(`external:${bibTitle}`)).toBe('The Bibliography Title');
    expect(labels.get(`external:${fetchedOnly}`)).toBe('The Fetched Title');
    expect(labels.get(`external:${neither}`)).toBe('field guide (neither.example)');
  }, coldStartMilliseconds);
});

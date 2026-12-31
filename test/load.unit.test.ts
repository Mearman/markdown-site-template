import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadSources } from '../src/lib/load';

const roots: string[] = [];

function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'load-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, '..'), { recursive: true });
    writeFileSync(absolute, text);
  }

  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('loadSources', () => {
  it('lists repository files', () => {
    const { allFiles } = loadSources(tree({ 'posts/2024-05-01-a.md': '# A\n', 'data/x.txt': 'x' }));
    expect(allFiles.has('posts/2024-05-01-a.md')).toBe(true);
    expect(allFiles.has('data/x.txt')).toBe(true);
  });

  it.each(['.git', '.next', '.turbo', 'node_modules', 'out'])('does not walk into %s, whose files change while a build runs', (directory) => {
    const { allFiles } = loadSources(tree({ 'posts/2024-05-01-a.md': '# A\n', [`${directory}/cache/entry.tmp`]: 'x' }));
    expect([...allFiles].filter((path) => path.startsWith(`${directory}/`))).toEqual([]);
  });
});

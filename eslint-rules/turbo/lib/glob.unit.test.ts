import { describe, expect, it } from 'vitest';

import { isCheckableGlob, matchingPaths } from './glob';

const paths = ['README.md', 'package.json', 'posts/2026-01-01-a.md', 'posts/a/b.md', 'src/lib/a.ts', 'src/lib/deep/b.ts', 'src/x.tsx', 'tsconfig.json'];

describe('matchingPaths', () => {
  it.each([
    ['*.md', ['README.md']],
    ['**/*.md', ['README.md', 'posts/2026-01-01-a.md', 'posts/a/b.md']],
    ['posts/*.md', ['posts/2026-01-01-a.md']],
    ['posts/**/*.md', ['posts/2026-01-01-a.md', 'posts/a/b.md']],
    ['src/**', ['src/lib/a.ts', 'src/lib/deep/b.ts', 'src/x.tsx']],
    ['src/lib', ['src/lib/a.ts', 'src/lib/deep/b.ts']],
    ['src/**/*.{ts,tsx}', ['src/lib/a.ts', 'src/lib/deep/b.ts', 'src/x.tsx']],
    ['src/lib/?.ts', ['src/lib/a.ts']],
    ['src/lib/[ab].ts', ['src/lib/a.ts']],
    ['src/lib/[!a].ts', []],
    ['./tsconfig.json', ['tsconfig.json']],
    ['$TURBO_ROOT$/package.json', ['package.json']],
    ['{README,package}.{md,json}', ['README.md', 'package.json']],
    ['package.json.bak', []],
    ['pack.json', []],
  ])('%s', (glob, expected) => {
    expect(matchingPaths(glob, paths)).toEqual(expected);
  });
});

describe('isCheckableGlob', () => {
  it.each([
    ['src/**', true],
    ['!src/**', false],
    ['$TURBO_DEFAULT$', false],
    ['$TURBO_EXTEND$', false],
  ])('%s', (entry, expected) => {
    expect(isCheckableGlob(entry)).toBe(expected);
  });
});

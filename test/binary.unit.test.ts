import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { binaryPathsFromEol, binaryPathsFromNumstat, binaryProblems, formatBinaryProblems } from '../src/lib/binary';

describe('binaryPathsFromNumstat', () => {
  it('picks the files git marks with dashes and ignores text changes', () => {
    expect(binaryPathsFromNumstat('3\t1\tposts/a.md\n-\t-\tposts/a/fig.bin\n0\t0\tposts/empty.md\n')).toEqual(['posts/a/fig.bin']);
  });
});

describe('binaryPathsFromEol', () => {
  it('picks index entries git reports as -text, not empty or text ones', () => {
    const eol = ['i/lf    w/lf    attr/                 \tposts/a.md', 'i/-text w/-text attr/                 \tposts/a/fig.bin', 'i/none  w/none  attr/                 \tposts/empty.md'].join('\n');
    expect(binaryPathsFromEol(eol)).toEqual(['posts/a/fig.bin']);
  });
});

describe('binaryProblems', () => {
  it('flags git-binary files and binary extensions, once each, in path order', () => {
    const problems = binaryProblems(['posts/b/photo.PNG', 'posts/a/data.dat', 'posts/a/ok.svg', 'posts/a/data.dat'], ['posts/a/data.dat']);
    expect(problems.map((problem) => problem.path)).toEqual(['posts/a/data.dat', 'posts/b/photo.PNG']);
    expect(problems.map((problem) => problem.reason)).toEqual(['git treats this file as binary', 'its extension is a binary format']);
  });

  it('allows text assets', () => {
    expect(binaryProblems(['app/icon.svg', 'data/references.json', 'posts/x/series.csv'], [])).toEqual([]);
  });

  it('says how to fix it', () => {
    expect(formatBinaryProblems(binaryProblems(['a.png'], []))).toContain('Keep assets as text');
    expect(formatBinaryProblems([])).toBe('');
  });
});

const root = mkdtempSync(join(tmpdir(), 'binary-fixture-'));
const git = (...args: readonly string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

describe('against a real repository', () => {
  it('sees a staged binary blob through both of git\'s views', () => {
    git('init', '-q');
    mkdirSync(join(root, 'posts'));
    writeFileSync(join(root, 'posts/a.md'), 'text\n');
    writeFileSync(join(root, 'posts/blob.dat'), Buffer.from('\u0000binary\u0000blob\u0000', 'latin1'));
    git('add', 'posts/a.md', 'posts/blob.dat');
    const numstat = git('diff', '--cached', '--numstat');
    const eol = git('ls-files', '--eol');
    expect(binaryPathsFromNumstat(numstat)).toEqual(['posts/blob.dat']);
    expect(binaryPathsFromEol(eol)).toEqual(['posts/blob.dat']);
  });
});

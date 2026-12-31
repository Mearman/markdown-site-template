import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { ESLint } from 'eslint';
import { afterEach, describe, expect, it } from 'vitest';

import { proseConfig, proseRuleSummaries } from '../eslint-rules/prose/prose-config';
import { isProseFile } from '../src/lib/prose/resources';
import { baselineOf, compareWithBaseline, readBaseline, shrinkBaseline, writeBaseline } from '../src/lib/prose/baseline';
import type { Finding } from '../src/lib/prose/check';

/* A line after the first findings', for a finding the baseline does not cover. */
const laterLine = 3;
const finding = (rule: string, evidence: string, line = 1): Finding => ({ column: 1, evidence, line, message: `${rule} broken`, rule, suggestion: 'fix it' });

describe('compareWithBaseline', () => {
  const found = new Map<string, readonly Finding[]>([
    ['posts/a.md', [finding('spelling-american', 'color'), finding('spelling-american', 'color', 2)]],
    ['posts/b.md', []],
  ]);

  it('passes when the baseline allows every finding and every allowance is still used', () => {
    expect(compareWithBaseline(found, readBaseline({ 'posts/a.md': { 'spelling-american': { color: 2 } } }), true)).toEqual([]);
  });

  it('fails a finding the baseline does not allow, even in a file it lists for the same rule', () => {
    const more = new Map([['posts/a.md', [finding('spelling-american', 'color'), finding('spelling-american', 'center', laterLine)]]]);

    expect(compareWithBaseline(more, readBaseline({ 'posts/a.md': { 'spelling-american': { center: 1, color: 1 } } }), true)).toEqual([]);
    expect(compareWithBaseline(more, readBaseline({ 'posts/a.md': { 'spelling-american': { color: 1 } } }), true)).toEqual([{ finding: finding('spelling-american', 'center', laterLine), kind: 'new', path: 'posts/a.md' }]);
  });

  it('fails a finding beyond the allowed count, reporting the later one', () => {
    expect(compareWithBaseline(found, readBaseline({ 'posts/a.md': { 'spelling-american': { color: 1 } } }), true)).toEqual([{ finding: finding('spelling-american', 'color', 2), kind: 'new', path: 'posts/a.md' }]);
  });

  it('fails an allowance that is larger than what is found, so a fixed finding must leave the baseline', () => {
    expect(compareWithBaseline(found, readBaseline({ 'posts/a.md': { 'spelling-american': { color: 3 } }, 'posts/b.md': { 'repeated-word': { the: 1 } } }), true)).toEqual([
      { evidence: 'color', excess: 1, kind: 'stale-entry', path: 'posts/a.md', rule: 'spelling-american' },
      { evidence: 'the', excess: 1, kind: 'stale-entry', path: 'posts/b.md', rule: 'repeated-word' },
    ]);
  });

  it('fails a listed file that no longer exists, but only when every file was checked', () => {
    const baseline = readBaseline({ 'posts/a.md': { 'spelling-american': { color: 2 } }, 'posts/gone.md': { 'repeated-word': { the: 1 } } });

    expect(compareWithBaseline(found, baseline, true)).toEqual([{ kind: 'stale-file', path: 'posts/gone.md' }]);
    expect(compareWithBaseline(found, baseline, false)).toEqual([]);
  });
});

describe('shrinkBaseline', () => {
  it('cuts each allowance to what is found and never adds a file, rule, evidence or count', () => {
    const found = new Map<string, readonly Finding[]>([
      ['posts/a.md', [finding('spelling-american', 'color'), finding('repeated-word', 'the')]],
      ['posts/new.md', [finding('spelling-american', 'color')]],
    ]);
    const shrunk = shrinkBaseline(found, readBaseline({ 'posts/a.md': { 'spelling-american': { center: 1, color: 3 } }, 'posts/gone.md': { 'repeated-word': { the: 1 } } }));

    expect(writeBaseline(shrunk)).toBe(`${JSON.stringify({ 'posts/a.md': { 'spelling-american': { color: 1 } } }, undefined, 2)}\n`);
  });
});

describe('writeBaseline', () => {
  it('sorts every level and drops empty entries, so the file only changes with its content', () => {
    const baseline = baselineOf(
      new Map([
        ['posts/b.md', [finding('z-rule', 'b'), finding('a-rule', 'y'), finding('a-rule', 'x'), finding('a-rule', 'x')]],
        ['posts/a.md', []],
      ]),
    );

    expect(writeBaseline(baseline)).toBe(`${JSON.stringify({ 'posts/b.md': { 'a-rule': { x: 2, y: 1 }, 'z-rule': { b: 1 } } }, undefined, 2)}\n`);
  });

  it('refuses a baseline whose counts are not positive whole numbers', () => {
    expect(() => readBaseline({ 'posts/a.md': { 'a-rule': { x: 0 } } })).toThrow();
  });
});

/* The ESLint block the hooks and CI run, and the maintenance command, on a throwaway tree holding the committed word lists. */
const cli = join(process.cwd(), 'scripts/check-prose.ts');
const jiti = join(process.cwd(), 'node_modules/.bin/jiti');
const baselineFile = 'data/prose-baseline.json';
const post = 'posts/2024-05-01-a-clean-post.md';
const other = 'posts/2024-05-02-another-post.md';
const good = '---\ntitle: A clean post\ndescription: It reads well.\n---\n# A clean post\n\nThe tool reads each file and writes a line.\n';
const bad = '---\ntitle: A clean post\n---\n# A clean post\n\nThe color is red and the the tool is robust.\n';
/* The American spelling, the repeated word and the banned word in `bad`. */
const badFindings = ['6:5 prose/spelling-american', '6:26 prose/repeated-word', '6:38 prose/ai-robust'];
const roots: string[] = [];

function tree(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'check-prose-')));
  roots.push(root);
  cpSync(join(process.cwd(), 'data/prose'), join(root, 'data/prose'), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
}

/* Each message as `line:column rule`, in ESLint's order. */
async function lint(root: string, path: string): Promise<readonly string[]> {
  const eslint = new ESLint({ cwd: root, overrideConfig: proseConfig(root), overrideConfigFile: true });
  const results = await eslint.lintFiles([path]);

  return results.flatMap((result) => result.messages.map((message) => `${String(message.line)}:${String(message.column)} ${message.ruleId ?? message.message}`));
}

function run(root: string, ...args: readonly string[]): { readonly code: number | null; readonly stdout: string } {
  const result = spawnSync(jiti, [cli, ...args], { cwd: root, encoding: 'utf8' });

  return { code: result.status, stdout: result.stdout };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/* Each lint reads the dictionary and each command also starts the TypeScript loader, so a test's budget is this per run times the runs it makes. */
const runMilliseconds = 60_000;

const threeRuns = 3;

function budget(runs: number): number {
  return runs * runMilliseconds;
}

describe('the prose lint', () => {
  it('passes a clean post and reports each finding of a bad one at its line and column', async () => {
    const root = tree({ [other]: bad, [post]: good });

    expect(await lint(root, post)).toEqual([]);
    expect(await lint(root, other)).toEqual(badFindings);
  }, budget(2));

  it('skips a markdown file that is not prose', async () => {
    const notes = 'posts/2024-05-01-a-clean-post/notes.md';

    expect(await lint(tree({ [notes]: bad }), notes)).toEqual([]);
  }, budget(1));

  it.each(['topics/a-topic.md', 'repos/owner/name.md', 'README.md', 'docs/a-doc.md'])('checks %s with the posts', async (path) => {
    expect(await lint(tree({ [path]: bad }), path)).toEqual(badFindings);
  }, budget(1));

  it('cannot be switched off from inside a file', async () => {
    const root = tree({ [post]: `<!-- eslint-disable -->\n\n${bad.slice(bad.indexOf('# '))}` });

    expect((await lint(root, post)).filter((message) => message.includes('prose/'))).toHaveLength(badFindings.length);
  }, budget(1));

  it('accepts a finding the baseline lists and fails one it does not', async () => {
    const root = tree({ [baselineFile]: JSON.stringify({ [post]: { 'ai-robust': { robust: 1 }, 'repeated-word': { the: 1 }, 'spelling-american': { color: 1 } } }), [other]: bad, [post]: bad });

    expect(await lint(root, post)).toEqual([]);
    expect(await lint(root, other)).toEqual(badFindings);
  }, budget(2));

  it('fails a baseline entry that is no longer true', async () => {
    const root = tree({ [baselineFile]: JSON.stringify({ [post]: { 'spelling-american': { color: 1 } } }), [post]: good });

    expect(await lint(root, post)).toEqual(['1:1 prose/spelling-american']);
  }, budget(1));
});

describe('the committed baseline', () => {
  it('lists only prose files that exist and rules that exist, which a per-file lint cannot see', () => {
    const known = new Set(proseRuleSummaries(process.cwd()).map(([id]) => id));
    const entries = [...readBaseline(JSON.parse(readFileSync(join(process.cwd(), baselineFile), 'utf8')))];

    expect(entries.filter(([path]) => !isProseFile(path) || !existsSync(join(process.cwd(), path)))).toEqual([]);
    expect(entries.flatMap(([, rules]) => [...rules.keys()].filter((id) => !known.has(id)))).toEqual([]);
  });
});

describe('the check-prose command', () => {
  it('refuses anything but its two options, so a typo cannot pass', () => {
    const root = tree({ [post]: good });
    const refused = [[], ['--shrink'], ['--shrink-baseline', post]];

    expect(refused.map((args) => run(root, ...args).code)).toEqual(refused.map(() => 2));
  }, budget(threeRuns));

  it('lists every rule', () => {
    const listed = run(tree({}), '--list-rules');

    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain('spelling-american\t');
    expect(listed.stdout).toContain('ai-em-dash\t');
  }, budget(1));

  it('drops entries that are no longer true and files that are gone when it shrinks', () => {
    const root = tree({ [baselineFile]: JSON.stringify({ [post]: { 'spelling-american': { color: 1 } }, 'posts/2024-05-03-gone.md': { 'ai-robust': { robust: 1 } } }), [post]: good });

    expect(run(root, '--shrink-baseline').code).toBe(0);
    expect(readFileSync(join(root, baselineFile), 'utf8')).toBe('{}\n');
  }, budget(1));

  it('never adds to an existing baseline when it shrinks it', () => {
    const root = tree({ [baselineFile]: '{}\n', [post]: bad });

    expect(run(root, '--shrink-baseline').code).toBe(0);
    expect(readFileSync(join(root, baselineFile), 'utf8')).toBe('{}\n');
  }, budget(1));

  it('writes the full current set only when there is no baseline yet', () => {
    const root = tree({ [post]: bad });

    expect(run(root, '--shrink-baseline').code).toBe(0);
    expect(JSON.parse(readFileSync(join(root, baselineFile), 'utf8'))).toEqual({ [post]: { 'ai-robust': { robust: 1 }, 'repeated-word': { the: 1 }, 'spelling-american': { color: 1 } } });
  }, budget(1));
});

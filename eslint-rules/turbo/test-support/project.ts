import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import json from '@eslint/json';
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

/** A rule tester for turbo.json files. */
export const tester = new RuleTester({ language: 'json/json', plugins: { json } });

/** A throwaway git repository holding `files`, all tracked; returns the path a turbo.json in it would have, which the rules resolve package.json, hooks, workflows and tracked files against. */
export function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'turbo-lint-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const environment = { ...process.env };
  for (const name of Object.keys(environment)) {
    if (name.startsWith('GIT_')) {
      Reflect.deleteProperty(environment, name);
    }
  }
  for (const args of [['init', '-q'], ['add', '-A']]) {
    const run = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: environment });
    if (run.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
    }
  }

  return join(root, 'turbo.json');
}

/** A turbo.json source whose tasks are `tasks`. */
export function turboJson(tasks: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ tasks });
}

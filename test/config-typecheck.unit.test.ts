import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, matchesGlob, relative } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/* A TypeScript config file that the program leaves out, or that the Turborepo task does not hash, would silently skip type checking; this finds either. */

const root = process.cwd();

/** A file named `*.config.ts` or `.*rc.ts`, at any depth, in any TypeScript extension. */
const configFile = /(?:\.config|(?:^|\/)\.[^/]*rc)\.[cm]?tsx?$/u;

/* Git run from a hook inherits GIT_DIR and friends, which would point these reads at the wrong checkout. */
const environment: NodeJS.ProcessEnv = { ...process.env };
for (const name of Object.keys(environment)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(environment, name);
  }
}

const run = (command: string, args: readonly string[]): readonly string[] => execFileSync(command, args, { cwd: root, encoding: 'utf8', env: environment }).split('\n').filter((line) => line !== '');

/* Building the program reads every source and declaration file, far past the default limit on a loaded runner. */
const programTimeout = 120_000;

const configs = run('git', ['ls-files']).filter((file) => configFile.test(file));

describe('type checking of the TypeScript config files', () => {
  it('finds config files to check', () => {
    expect(configs).toContain('eslint.config.ts');
  });

  it('includes every one of them in the program tsc checks', { timeout: programTimeout }, () => {
    const program = new Set(run(join(root, 'node_modules/.bin/tsc'), ['--noEmit', '--listFilesOnly']).map((file) => relative(root, file)));

    expect(configs.filter((file) => !program.has(file))).toEqual([]);
  });

  it('hashes every one of them into the typecheck task', () => {
    const turbo = z.object({ tasks: z.object({ typecheck: z.object({ inputs: z.array(z.string()) }) }) }).parse(JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')));
    const { inputs } = turbo.tasks.typecheck;
    const excluded = inputs.filter((glob) => glob.startsWith('!')).map((glob) => glob.slice(1));
    const included = inputs.filter((glob) => !glob.startsWith('!'));

    expect(configs.filter((file) => !included.some((glob) => matchesGlob(file, glob)) || excluded.some((glob) => matchesGlob(file, glob)))).toEqual([]);
  });
});

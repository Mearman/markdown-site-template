import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/* The prose check runs on commit (lint-staged on the staged prose files), on push and in CI (the Turborepo run), with no way round it; these read the wiring files so a change that drops it fails here. */

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

/** The tasks of each `pnpm turbo run` line in a file. */
function turboTasks(path: string): readonly (readonly string[])[] {
  return [...read(path).matchAll(/pnpm turbo run (?<tasks>[\w: -]+?)(?: >&2)?$/gmu)].map((match) => (match.groups?.tasks ?? '').trim().split(/\s+/u));
}

describe('the prose check wiring', () => {
  it('is a package script linting every prose file with ESLint', () => {
    const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read('package.json')));

    expect(scripts['check:prose']).toBe('eslint README.md "{docs,posts,pages,topics,repos}/**/*.md"');
  });

  it('runs on the staged posts, pages, topics, repository notes, README and docs before each commit', () => {
    const config = z.record(z.string(), z.union([z.string(), z.array(z.string())])).parse(JSON.parse(read('.lintstagedrc.json')));
    const globs = Object.entries(config)
      .filter(([, command]) => [command].flat().includes('eslint --no-warn-ignored'))
      .map(([glob]) => glob);

    expect(globs).toEqual(['{README.md,{docs,posts,pages,topics,repos}/**/*.md}']);
  });

  it('is in the Turborepo run of the pre-push hook and of CI', () => {
    for (const path of ['.husky/pre-push', '.github/workflows/pages.yml']) {
      const runs = turboTasks(path);

      expect(runs.length, path).toBeGreaterThan(0);
      for (const tasks of runs) {
        expect(tasks, path).toContain('check:prose');
      }
    }
  });

  it('is a Turborepo task with listed inputs, whose completeness test/task-inputs proves', () => {
    const turbo = z.object({ tasks: z.record(z.string(), z.object({ inputs: z.array(z.string()).optional() })) }).parse(JSON.parse(read('turbo.json')));
    const inputs = turbo.tasks['check:prose']?.inputs ?? [];

    expect(inputs).not.toHaveLength(0);
    expect(inputs).not.toContain('$TURBO_DEFAULT$');
  });
});

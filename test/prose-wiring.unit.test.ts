import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import lintStaged from '../lint-staged.config';

/* The prose check runs on commit (lint-staged on the staged prose files), on push and in CI (the Turborepo run), with no way round it; these read the wiring files so a change that drops it fails here. */

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('the prose check wiring', () => {
  it('is a package script linting every prose file with ESLint', () => {
    const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read('package.json')));

    expect(scripts['check:prose']).toBe('eslint README.md "{docs,posts,pages,topics,repos}/**/*.md"');
  });

  it('runs on the staged posts, pages, topics, repository notes, README and docs before each commit', () => {
    const globs = Object.entries(lintStaged)
      .filter(([, command]) => [command].flat().includes('eslint --no-warn-ignored'))
      .map(([glob]) => glob);

    expect(globs).toEqual(['{README.md,{docs,posts,pages,topics,repos}/**/*.md}']);
  });

  it('is in the check script that the pre-push hook and CI run', () => {
    const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read('package.json')));

    expect(scripts.check?.split(' ')).toContain('check:prose');
    for (const path of ['.husky/pre-push', '.github/workflows/pages.yml']) {
      expect(read(path), path).toMatch(/pnpm check(?: >&2)?$/mu);
    }
  });

  it('is a Turborepo task with listed inputs, whose completeness test/task-inputs proves', () => {
    const turbo = z.object({ tasks: z.record(z.string(), z.object({ inputs: z.array(z.string()).optional() })) }).parse(JSON.parse(read('turbo.json')));
    const inputs = turbo.tasks['check:prose']?.inputs ?? [];

    expect(inputs).not.toHaveLength(0);
    expect(inputs).not.toContain('$TURBO_DEFAULT$');
  });
});

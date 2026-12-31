import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const scripts = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))).scripts;

const tasks = z.object({
  tasks: z.record(z.string(), z.object({
    cache: z.boolean().optional(),
    dependsOn: z.array(z.string()).optional(),
    outputs: z.array(z.string()).optional(),
  })),
}).parse(JSON.parse(readFileSync(join(process.cwd(), 'turbo.json'), 'utf8'))).tasks;

/* Walk each public entry point's task dependencies once, as Turbo does. */
function expand(name: string): readonly string[] {
  const body = scripts[name];
  if (body === undefined) {
    throw new Error(`package.json has no ${name} script`);
  }
  const seen = new Set<string>();
  const run = (task: string): string[] => {
    if (seen.has(task)) {
      return [];
    }
    seen.add(task);
    const definition = tasks[task];
    const command = scripts[task];
    if (definition === undefined || command === undefined) {
      throw new Error(`Unknown Turbo task ${task}`);
    }

    return [...(definition.dependsOn ?? []).flatMap(run), command];
  };

  return body.startsWith('turbo run ') ? body.slice('turbo run '.length).split(' ').flatMap(run) : [body];
}

const titlesFetch = 'jiti scripts/titles.ts';
const visibilityFetch = 'jiti scripts/repo-visibility.ts';

describe('package scripts', () => {
  it.each(['dev', 'test', 'route:graph'])('%s neither fetches page titles nor asks GitHub, so it works offline with no token', (name) => {
    expect(expand(name)).not.toContain(titlesFetch);
    expect(expand(name)).not.toContain(visibilityFetch);
  });

  it.each(['build', 'test:built', 'check:built'])('%s asks GitHub about the repositories exactly once', (name) => {
    expect(expand(name).filter((command) => command === visibilityFetch)).toHaveLength(1);
  });

  it('build fetches the page titles and checks repository visibility before the Next.js build', () => {
    const commands = expand('build');
    const nextBuild = commands.findIndex((command) => command.startsWith('next build'));

    expect(nextBuild).toBeGreaterThan(-1);
    expect(commands.indexOf(titlesFetch)).toBeGreaterThan(-1);
    expect(commands.indexOf(titlesFetch)).toBeLessThan(nextBuild);
    expect(commands.indexOf(visibilityFetch)).toBeGreaterThan(-1);
    expect(commands.indexOf(visibilityFetch)).toBeLessThan(nextBuild);
  });

  it('can restore each generated output without repeating earlier work', () => {
    expect(tasks.titles?.outputs).toContain('node_modules/.cache/site-data/external-titles.json');
    expect(tasks['generate:font']?.outputs).toContain('node_modules/.cache/site-data/pinned-title-font.json');
    expect(tasks['route:graph']?.outputs).toContain('node_modules/.cache/graph-route/*.json');
    expect(tasks['build:export']?.outputs).toEqual(['out/**', '!out/pagefind/**', '!out/sw.js']);
    expect(tasks['build:index']?.outputs).toEqual(['out/pagefind/**']);
    expect(tasks['build:sw']?.outputs).toEqual(['out/sw.js']);
    for (const task of ['titles', 'generate:font', 'route:graph', 'build:export', 'build:index', 'build:sw', 'test:export']) {
      expect(tasks[task]?.cache, task).not.toBe(false);
    }
    expect(tasks['check:urls']?.cache).toBe(false);
    expect(tasks.visibility?.cache).toBe(false);
    expect(tasks['check:export']?.cache).toBe(false);
    expect(tasks['clean:export']?.cache).toBe(false);
    expect(expand('build')).toEqual([titlesFetch, 'jiti scripts/generate-title-font.ts', 'jiti scripts/route-graph.ts', visibilityFetch, 'jiti scripts/clean-export.ts', 'next build --webpack', 'pagefind --site out', 'serwist build serwist.config.ts']);
    expect(expand('test:built')).toEqual([...expand('build'), 'vitest run --project built-output']);
    expect(expand('check:built')).toEqual([...expand('test:built'), 'git diff --exit-code']);
  });

  it('runs the full Pages checks locally before a push, through one script', () => {
    for (const file of ['.husky/pre-push', '.github/workflows/pages.yml']) {
      expect(readFileSync(join(process.cwd(), file), 'utf8'), file).toMatch(/pnpm check(?: >&2)?$/mu);
    }
    expect(expand('check')).toEqual(expect.arrayContaining([...expand('check:built'), 'jiti scripts/check-screen.ts', 'jiti scripts/check-urls.ts', 'tsc --noEmit', 'vitest run --project unit', 'vitest run --project task-inputs']));
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import loadConfig from 'next/dist/server/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import webpack from 'webpack';
import type { Compilation, Compiler, Configuration, WebpackPluginInstance } from 'webpack';

import nextConfig from '../next.config';
import { loadSources } from '../src/lib/load';
import type * as Load from '../src/lib/load';

/* Every whole-site computation (the site model, the graph, the indexes) starts by loading the sources, so counting `loadSources` calls counts whole-site work. The real function still runs, so a plugin that uses its result keeps working. */
const loads: string[] = [];
vi.mock('../src/lib/load', async (importOriginal) => {
  const original = await importOriginal<typeof Load>();

  return {
    ...original,
    loadSources: (root: string): ReturnType<typeof original.loadSources> => {
      loads.push(root);

      return original.loadSources(root);
    },
  };
});

/* The first compile in a test file loads webpack, and the second loads the Next.js configuration and the vanilla-extract plugin as well. */
const coldStartMilliseconds = 60_000;

/* How many child compilers the stand-in plugin starts per compilation: `@vanilla-extract/webpack-plugin` starts one per style file, so any count above one shows whether work runs again in every child compiler. */
const CHILD_COMPILES = 3;

/* Runs one child compiler of a compilation to its end. */
async function runChild(compilation: Compilation, name: string): Promise<void> {
  const child = compilation.createChildCompiler(name, {}, []);
  await new Promise<void>((resolve, reject) => {
    child.runAsChild((error) => {
      if (error === null) {
        resolve();
      } else {
        reject(error);
      }
    });
  });
}

/* Starts `CHILD_COMPILES` child compilers while every top-level compilation builds its modules, as a loader that compiles a module of its own does. */
class ChildCompilesPlugin {
  public apply(compiler: Compiler): void {
    compiler.hooks.make.tapPromise('ChildCompilesPlugin', async (compilation: Compilation) => {
      await Promise.all(Array.from({ length: CHILD_COMPILES }, async (_, index) => runChild(compilation, `child-${String(index)}`)));
    });
  }
}

/* The shape of the removed generated-files plugin before it was fixed: whole-site work in a `beforeCompile` tap, which webpack copies into every child compiler. */
class BeforeCompileLoadPlugin {
  public apply(compiler: Compiler): void {
    compiler.hooks.beforeCompile.tap('BeforeCompileLoadPlugin', () => {
      loadSources(compiler.context);
    });
  }
}

const roots: string[] = [];

afterEach(() => {
  loads.length = 0;
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/* A directory holding a one-line entry module, removed after the test. */
function entryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'next-webpack-'));
  roots.push(root);
  writeFileSync(join(root, 'entry.js'), 'export const value = 1;\n');

  return root;
}

/* Runs one real webpack compile of the configuration, with the child compiles added. */
async function compileOnce(config: Configuration): Promise<void> {
  const compiler = webpack({ ...config, plugins: [...(config.plugins ?? []), new ChildCompilesPlugin()] });
  await new Promise<void>((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close(() => {
        if (error !== null) {
          reject(error);
        } else if (stats?.hasErrors() === true) {
          reject(new Error(stats.toString('errors-only')));
        } else {
          resolve();
        }
      });
    });
  });
}

/* The webpack configuration of one compile of a one-line entry, before `next.config.ts` adds anything: a CSS rule group like the one Next.js builds, which the vanilla-extract plugin adds its own rule to. */
function baseConfig(root: string, plugins: readonly WebpackPluginInstance[]): Configuration {
  return { context: root, entry: './entry.js', mode: 'none', module: { rules: [{ oneOf: [{ test: /\.css$/u }] }] }, output: { path: join(root, 'out') }, plugins: [...plugins] };
}

describe('whole-site work in the Next.js webpack compile', () => {
  it('is seen once per child compiler by this harness when it runs from a hook webpack copies into child compilers', async () => {
    const root = entryRoot();
    await compileOnce(baseConfig(root, [new BeforeCompileLoadPlugin()]));

    expect(loads).toHaveLength(1 + CHILD_COMPILES);
  }, coldStartMilliseconds);

  it('runs at most once per compile under the webpack configuration next.config.ts makes, not again in every child compiler', async () => {
    const root = entryRoot();
    const { webpack: configure } = nextConfig(PHASE_PRODUCTION_BUILD);
    if (typeof configure !== 'function') {
      throw new TypeError('next.config.ts has no webpack function; the vanilla-extract plugin always adds one');
    }
    const resolved = await loadConfig(PHASE_PRODUCTION_BUILD, process.cwd());
    const config = baseConfig(root, []);
    /* The vanilla-extract wrapper adds its plugins to the configuration it is given and returns that same object, so the compile below runs everything next.config.ts adds. */
    expect(configure(config, { buildId: 'test', config: resolved, defaultLoaders: { babel: undefined }, dev: false, dir: process.cwd(), isServer: true, nextRuntime: 'nodejs', totalPages: 0, webpack })).toBe(config);
    await compileOnce(config);

    expect(loads.length).toBeLessThanOrEqual(1);
  }, coldStartMilliseconds);
});

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/* A task's `inputs` are complete when every tracked file the task reads is one Turborepo hashes for it: a read file left out is a change that replays a stale cached pass. Each cacheable task whose inputs are listed (not `$TURBO_DEFAULT$`, which hashes everything) and which declares no outputs is run for real, outside Turborepo and so outside its cache, with a preload that records every path the command and the processes it starts read through `fs`; the tracked ones must all be among the files `turbo run <task> --dry=json` lists as the task's inputs, or Turborepo's global inputs. What it cannot see is in `trace-fs.ts`, and a directory listing is not a file read, so a file added to a listed directory is covered only by a glob that reaches it. A task with outputs builds something others use and costs a whole build to run, so it is not swept: its inputs are held by the other checks on turbo.json only. */

const root = process.cwd();
/* A Turborepo dry run can take over 20 seconds alongside the full build on the Pages runner. */
const dryRunTimeoutMilliseconds = 60_000;
/* One traced task is a whole lint, type check or test run, so this is far above any single test's own work and below a hang. */
const taskTimeoutMilliseconds = 1_200_000;
/* Characters of a failing command's output the assertion message keeps. */
const tailCharacters = 2000;
const maxOutputBytes = 268_435_456;
/* The environment of the traced commands: this process's, without git's own variables (a hook run sets them), a preload of its own, or Turborepo's. */
const environment = { ...process.env };
for (const name of Object.keys(environment)) {
  if (name.startsWith('GIT_') || name === 'NODE_OPTIONS' || name.startsWith('TURBO_')) {
    Reflect.deleteProperty(environment, name);
  }
}

const turbo = z.object({ tasks: z.record(z.string(), z.object({ cache: z.boolean().optional(), inputs: z.array(z.string()).optional(), outputs: z.array(z.string()).optional() })) }).parse(JSON.parse(readFileSync(join(root, 'turbo.json'), 'utf8')));
const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
const dryRun = z.object({
  globalCacheInputs: z.object({ files: z.record(z.string(), z.string()) }),
  tasks: z.array(z.object({ inputs: z.record(z.string(), z.string()), taskId: z.string() })),
});

function run(command: string, args: readonly string[], extra: Readonly<Record<string, string>> = {}): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...environment, DO_NOT_TRACK: '1', ...extra }, maxBuffer: maxOutputBytes });

  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

/** The files Turborepo hashes for a task, repository-relative: its listed inputs and the global inputs. */
function hashedFiles(task: string): ReadonlySet<string> {
  const dry = run(join(root, 'node_modules/.bin/turbo'), ['run', task, '--dry=json']);
  expect(dry.status, dry.stderr).toBe(0);
  const parsed = dryRun.parse(JSON.parse(dry.stdout.slice(dry.stdout.indexOf('{'))));
  const entry = parsed.tasks.find((candidate) => candidate.taskId === task);
  if (entry === undefined) {
    throw new Error(`turbo run ${task} --dry=json lists no task ${task}`);
  }

  return new Set([...Object.keys(entry.inputs), ...Object.keys(parsed.globalCacheInputs.files)]);
}

/** The tracked files a command reads, repository-relative, in order. */
function trackedFilesRead(script: string, tracked: ReadonlySet<string>): readonly string[] {
  const log = join(mkdtempSync(join(tmpdir(), 'task-inputs-')), 'reads.log');
  writeFileSync(log, '');
  const result = run('sh', ['-c', script], {
    NODE_OPTIONS: `--import ${join(root, 'test/task-inputs/trace-fs.ts')}`,
    PATH: `${join(root, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
    TRACE_FS_LOG: log,
    TRACE_FS_ROOT: root,
  });
  expect(result.status, `${script} must pass for its reads to be the whole run's:\n${result.stdout.slice(-tailCharacters)}\n${result.stderr.slice(-tailCharacters)}`).toBe(0);

  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((path) => path !== '')
    .map((path) => relative(root, path))
    .filter((path) => tracked.has(path));
}

/** The files in `paths` that git ignores. */
function ignoredAmong(paths: readonly string[]): readonly string[] {
  const result = spawnSync('git', ['check-ignore', '-z', '--stdin'], { cwd: root, encoding: 'utf8', env: environment, input: paths.join('\0'), maxBuffer: maxOutputBytes });
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`git check-ignore failed: ${result.stderr}`);
  }

  return result.stdout.split('\0').filter((path) => path !== '');
}

const tracked = new Set(run('git', ['ls-files', '-z', '--recurse-submodules']).stdout.split('\0').filter((path) => path !== ''));
const listed = Object.entries(turbo.tasks)
  .filter(([, task]) => task.inputs !== undefined && !task.inputs.includes('$TURBO_DEFAULT$'))
  .map(([name]) => name);
/* Never invoke live checks or clean the export while tracing cacheable tasks. */
const swept = listed.filter((name) => turbo.tasks[name]?.cache !== false && turbo.tasks[name]?.outputs === undefined);

describe('a task with listed inputs', () => {
  it('has at least one to sweep', () => {
    expect(swept.length).toBeGreaterThan(0);
  });

  /* A glob over every file of one extension reaches files git ignores unless it excludes them: Turborepo's own cache under `.turbo/`, `node_modules` and build output would then change the hash of a task that never read them. */
  it.each(listed)('%s hashes no file git ignores', { timeout: dryRunTimeoutMilliseconds }, (name) => {
    const untracked = [...hashedFiles(name)].filter((path) => !tracked.has(path));

    /* Git metadata is outside the working tree, so check-ignore alone misses it. */
    expect(untracked.some((path) => path.startsWith('.git/')), `the inputs of ${name} include Git metadata`).toBe(false);
    expect(ignoredAmong(untracked), `the inputs of ${name} reach files git ignores`).toEqual([]);
  });

  it.each(swept)('%s hashes every tracked file it reads', { timeout: taskTimeoutMilliseconds }, (name) => {
    const script = scripts[name];
    if (script === undefined) {
      throw new Error(`package.json has no script ${name}`);
    }
    const hashed = hashedFiles(name);
    const missing = [...new Set(trackedFilesRead(script, tracked))].filter((path) => !hashed.has(path)).sort();

    expect(missing, `the inputs of ${name} leave out tracked files it reads`).toEqual([]);
  });
});

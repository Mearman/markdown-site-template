import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const hook = join(repoRoot, '.husky/pre-push');
const jitiBin = join(repoRoot, 'node_modules/.bin/jiti');
const screenScript = join(repoRoot, 'scripts/check-screen.ts');
const zero = '0000000000000000000000000000000000000000';
const executable = 0o755;
const sampleLength = 24;
/* Each case starts git processes and check-screen runs under jiti; a loaded machine needs room for each process. */
const processesPerCase = 16;
const millisecondsPerProcess = 10_000;
const caseTimeout = processesPerCase * millisecondsPerProcess;

const tempRoots: string[] = [];

afterAll(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { force: true, recursive: true });
  }
});

interface Setup {
  readonly bin: string;
  readonly dir: string;
  readonly git: (...args: readonly string[]) => string;
  readonly configFile: string;
  readonly outer: string;
}

function createRepo(withSources: boolean): Setup {
  const outer = mkdtempSync(join(tmpdir(), 'pre-push-hook-'));
  tempRoots.push(outer);
  const dir = join(outer, 'repo');
  const bin = join(outer, 'bin');
  const configFile = join(outer, 'config.json');
  mkdirSync(dir);
  mkdirSync(bin);

  /* Stub pnpm so `check:screen` runs the real repository screener against the temp repo while `install`/`check` fail fast without running a Next.js build. */
  const pnpmStub = [
    '#!/bin/sh',
    'if [ "$1" = "check:screen" ]; then',
    '  shift',
    `  exec "${jitiBin}" "${screenScript}" "$@"`,
    'fi',
    'exit 1',
    '',
  ].join('\n');
  writeFileSync(join(bin, 'pnpm'), pnpmStub);
  chmodSync(join(bin, 'pnpm'), executable);

  if (withSources) {
    writeFileSync(configFile,JSON.stringify({clients:['FORBIDDEN_CLIENT'],hosts:['fictional-host']}));
  }
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo 'example/fictional-repo'
`);
  chmodSync(join(bin, 'gh'), executable);

  const git = (...args: readonly string[]): string => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
    if (run.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
    }

    return run.stdout.trim();
  };

  git('init', '-q');

  return { bin, dir, git, configFile, outer };
}

function runPrePush(
  setup: Setup,
  lines: readonly string[],
  options: { readonly allowMissing?: boolean; readonly cache?: string } = {},
): { readonly status: number | null; readonly stderr: string } {
  const cleanPath = process.env.PATH ?? '';
  const nodeDir = dirname(process.execPath);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BLOG_SCREEN_CONFIG: setup.configFile,
    PATH: `${setup.bin}${delimiter}${nodeDir}${delimiter}${cleanPath}`,
    XDG_CACHE_HOME: join(setup.outer, 'cache'),
  };
  if (options.cache === undefined) {
    delete env.TURBO_CACHE_DIR;
  } else {
    env.TURBO_CACHE_DIR = options.cache;
  }
  if (options.allowMissing === true) {
    env.BLOG_SCREEN_ALLOW_MISSING = '1';
  } else {
    delete env.BLOG_SCREEN_ALLOW_MISSING;
  }

  const run = spawnSync('sh', [hook, 'origin', 'https://example.com/r.git'], {
    cwd: setup.dir,
    encoding: 'utf8',
    env,
    input: `${lines.join('\n')}\n`,
  });

  return { status: run.status, stderr: run.stderr };
}

describe('the pre-push hook', () => {
  it.each([undefined, 'local cache'])('keeps completed searches when a checked worktree fails with TURBO_CACHE_DIR %s', (cache) => {
    const setup = createRepo(true);
    const steps = join(setup.dir, 'node_modules/.cache/graph-route/steps');
    const store = join(setup.dir, cache ?? 'unused');
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, 'cached'), 'source');
    writeFileSync(join(setup.dir, 'post.md'), 'A post.\n');
    setup.git('add', 'post.md');
    setup.git('commit', '-qm', 'docs: add post');
    const tip = setup.git('rev-parse', 'HEAD');
    const stub = join(setup.bin, 'pnpm');
    writeFileSync(stub, readFileSync(stub, 'utf8').replace('exit 1', `
if [ "$1" = install ]; then exit 0; fi
if [ "$1" = check ]; then
  if [ -n "\${TURBO_CACHE_DIR:-}" ]; then cat "$TURBO_CACHE_DIR/cached"; else printf unset; fi > node_modules/.cache/graph-route/steps/saved
fi
exit 1`));

    const result = runPrePush(setup, [`refs/heads/main ${tip} refs/heads/main ${zero}`], cache === undefined ? {} : { cache });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('the checks above failed');
    expect(readFileSync(join(steps, 'saved'), 'utf8')).toBe(cache === undefined ? 'unset' : 'source');
  }, caseTimeout);

  it('lets an archive tag on an already-remote commit push through without screening or code checks', () => {
    const setup = createRepo(false);
    writeFileSync(join(setup.dir, 'file.txt'), 'x\n');
    setup.git('add', 'file.txt');
    setup.git('commit', '-q', '-m', 'chore: init');
    const sha = setup.git('rev-parse', 'HEAD');
    setup.git('update-ref', 'refs/remotes/origin/main', sha);

    const result = runPrePush(setup, [`refs/tags/archive/example ${sha} refs/tags/archive/example ${zero}`]);
    expect(result.stderr).not.toContain('pre-push: checking');
    expect(result.status).toBe(0);
  }, caseTimeout);

  it('screens an unpushed tag commit without running full code checks', () => {
    const setup = createRepo(true);
    writeFileSync(join(setup.dir, 'clean.txt'), 'hello\n');
    setup.git('add', 'clean.txt');
    setup.git('commit', '-q', '-m', 'chore: clean');
    const cleanSha = setup.git('rev-parse', 'HEAD');

    const cleanResult = runPrePush(setup, [`refs/tags/v1 ${cleanSha} refs/tags/v1 ${zero}`]);
    expect(cleanResult.stderr).not.toContain('pre-push: checking');
    expect(cleanResult.status).toBe(0);

    writeFileSync(join(setup.dir, 'leak.txt'), `ghp_${'a'.repeat(sampleLength)}\n`);
    setup.git('add', 'leak.txt');
    setup.git('commit', '-q', '-m', 'chore: secret');
    const badSha = setup.git('rev-parse', 'HEAD');

    const badResult = runPrePush(setup, [`refs/tags/v2 ${badSha} refs/tags/v2 ${zero}`]);
    expect(badResult.status).toBe(1);
    expect(badResult.stderr).toContain('credential');
  }, caseTimeout);

  it('fails closed when the live configuration is missing and BLOG_SCREEN_ALLOW_MISSING is unset', () => {
    const setup = createRepo(false);
    writeFileSync(join(setup.dir, 'file.txt'), 'x\n');
    setup.git('add', 'file.txt');
    setup.git('commit', '-q', '-m', 'chore: init');
    const sha = setup.git('rev-parse', 'HEAD');

    const result = runPrePush(setup, [`refs/heads/example ${sha} refs/heads/example ${zero}`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cannot load private sources');
  }, caseTimeout);

  it('runs code checks on a branch push when BLOG_SCREEN_ALLOW_MISSING=1 is set', () => {
    const setup = createRepo(false);
    writeFileSync(join(setup.dir, 'file.txt'), 'x\n');
    setup.git('add', 'file.txt');
    setup.git('commit', '-q', '-m', 'chore: init');
    const sha = setup.git('rev-parse', 'HEAD');

    const result = runPrePush(setup, [`refs/heads/example ${sha} refs/heads/example ${zero}`], { allowMissing: true });
    expect(result.stderr).toContain('BLOG_SCREEN_ALLOW_MISSING=1');
    expect(result.stderr).toContain('pre-push: checking');
    expect(result.status).toBe(1);
  }, caseTimeout);

  it('rejects a secret introduced in an intermediate commit even when removed at the tip', () => {
    const setup = createRepo(true);
    writeFileSync(join(setup.dir, 'base.txt'), 'ok\n');
    setup.git('add', 'base.txt');
    setup.git('commit', '-q', '-m', 'chore: base');
    const baseSha = setup.git('rev-parse', 'HEAD');
    setup.git('update-ref', 'refs/remotes/origin/main', baseSha);

    writeFileSync(join(setup.dir, 'secret.txt'), `token = ghp_${'b'.repeat(sampleLength)}\n`);
    setup.git('add', 'secret.txt');
    setup.git('commit', '-q', '-m', 'chore: add secret');

    writeFileSync(join(setup.dir, 'secret.txt'), 'redacted\n');
    setup.git('add', 'secret.txt');
    setup.git('commit', '-q', '-m', 'chore: remove secret');
    const tipSha = setup.git('rev-parse', 'HEAD');

    const result = runPrePush(setup, [`refs/heads/main ${tipSha} refs/remotes/origin/main ${baseSha}`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('credential');
    expect(result.stderr).not.toContain('pre-push: checking');
  }, caseTimeout);

  it('screens private terms in intermediate commits without printing matches', () => {
    const setup = createRepo(true);
    writeFileSync(join(setup.dir, 'first.txt'), 'clean\n');
    setup.git('add', 'first.txt');
    setup.git('commit', '-q', '-m', 'chore: first');

    writeFileSync(join(setup.dir, 'second.md'), 'example/fictional-repo\n');
    setup.git('add', 'second.md');
    setup.git('commit', '-q', '-m', 'chore: leak private name');

    writeFileSync(join(setup.dir, 'second.md'), 'cleaned up\n');
    setup.git('add', 'second.md');
    setup.git('commit', '-q', '-m', 'chore: clean up');
    const tipSha = setup.git('rev-parse', 'HEAD');

    const result = runPrePush(setup, [`refs/heads/example ${tipSha} refs/heads/example ${zero}`]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('private repository: private term detected');
    expect(result.stderr).not.toContain('fictional-repo');
  }, caseTimeout);
});

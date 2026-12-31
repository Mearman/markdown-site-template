import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const preCommitHook = join(repoRoot, '.husky/pre-commit');
const commitMsgHook = join(repoRoot, '.husky/commit-msg');
const jitiBin = join(repoRoot, 'node_modules/.bin/jiti');
const binaryScript = join(repoRoot, 'scripts/check-binary.ts');
const screenScript = join(repoRoot, 'scripts/check-screen.ts');
const commitlintBin = join(repoRoot, 'node_modules/.bin/commitlint');
const commitlintConfig = join(repoRoot, 'commitlint.config.ts');
const executable = 0o755;
const sampleLength = 24;
const processesPerCase = 16;
const millisecondsPerProcess = 10_000;
const caseTimeout = processesPerCase * millisecondsPerProcess;

const tempRoots: string[] = [];

afterAll(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { force: true, recursive: true });
  }
});

interface HookRepo {
  readonly bin: string;
  readonly dir: string;
  readonly git: (...args: readonly string[]) => string;
  readonly configFile: string;
  readonly outer: string;
}

function createHookRepo(withSources: boolean): HookRepo {
  const outer = mkdtempSync(join(tmpdir(), 'git-hooks-'));
  tempRoots.push(outer);
  const dir = join(outer, 'repo');
  const bin = join(outer, 'bin');
  const configFile = join(outer, 'config.json');
  mkdirSync(dir);
  mkdirSync(bin);

  const pnpmStub = [
    '#!/bin/sh',
    'case "$1" in',
    '  check:binary)',
    '    shift',
    `    exec "${jitiBin}" "${binaryScript}" "$@"`,
    '    ;;',
    '  check:screen)',
    '    shift',
    `    exec "${jitiBin}" "${screenScript}" "$@"`,
    '    ;;',
    '  exec)',
    '    shift',
    '    case "$1" in',
    '      commitlint)',
    '        shift',
    `        exec "${commitlintBin}" --config "${commitlintConfig}" "$@"`,
    '        ;;',
    '      lint-staged)',
    '        exit 0',
    '        ;;',
    '    esac',
    '    ;;',
    'esac',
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

function hookEnv(setup: HookRepo, allowMissing = false): NodeJS.ProcessEnv {
  const cleanPath = process.env.PATH ?? '';
  const nodeDir = dirname(process.execPath);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    BLOG_SCREEN_CONFIG: setup.configFile,
    PATH: `${setup.bin}${delimiter}${nodeDir}${delimiter}${cleanPath}`,
    XDG_CACHE_HOME: join(setup.outer, 'cache'),
  };
  if (allowMissing) {
    env.BLOG_SCREEN_ALLOW_MISSING = '1';
  } else {
    delete env.BLOG_SCREEN_ALLOW_MISSING;
  }

  return env;
}

function pathWithoutExecutable(rawPath: string, name: string, tempRoot: string): string {
  return rawPath
    .split(delimiter)
    .filter((dir) => dir !== '')
    .map((dir, index) => {
      if (!existsSync(join(dir, name))) {
        return dir;
      }
      const masked = join(tempRoot, `masked-${String(index)}`);
      mkdirSync(masked);
      for (const entry of readdirSync(dir)) {
        if (entry !== name) {
          symlinkSync(join(dir, entry), join(masked, entry));
        }
      }

      return masked;
    })
    .join(delimiter);
}

/* A SHA-1 object name in hexadecimal; the submodule's commit need not exist. */
const shaLength = 40;

describe('the whole-tree screen', () => {
  it('passes over a submodule, which is a directory with no content of this repository', () => {
    const setup = createHookRepo(true);
    writeFileSync(join(setup.dir, 'note.txt'), 'clean\n');
    setup.git('add', 'note.txt');
    mkdirSync(join(setup.dir, 'module'));
    setup.git('update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(shaLength)},module`);

    const run = spawnSync(jitiBin, [screenScript], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup) });
    expect(run.status, run.stderr).toBe(0);
  }, caseTimeout);
});

describe('the pre-commit hook', () => {
  it('fails closed when the live configuration is missing and BLOG_SCREEN_ALLOW_MISSING is unset', () => {
    const setup = createHookRepo(false);
    writeFileSync(join(setup.dir, 'note.txt'), 'clean\n');
    setup.git('add', 'note.txt');

    const run = spawnSync('sh', [preCommitHook], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup, false) });
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('cannot load private sources');
  }, caseTimeout);

  it('passes clean staged changes with BLOG_SCREEN_ALLOW_MISSING=1 or when blog-screen passes', () => {
    const setupMissing = createHookRepo(false);
    writeFileSync(join(setupMissing.dir, 'note.txt'), 'clean\n');
    setupMissing.git('add', 'note.txt');
    const allowRun = spawnSync('sh', [preCommitHook], { cwd: setupMissing.dir, encoding: 'utf8', env: hookEnv(setupMissing, true) });
    expect(allowRun.status).toBe(0);
    expect(allowRun.stderr).toContain('BLOG_SCREEN_ALLOW_MISSING=1');

    const setupStub = createHookRepo(true);
    writeFileSync(join(setupStub.dir, 'note.txt'), 'clean\n');
    setupStub.git('add', 'note.txt');
    const stubRun = spawnSync('sh', [preCommitHook], { cwd: setupStub.dir, encoding: 'utf8', env: hookEnv(setupStub, false) });
    expect(stubRun.status).toBe(0);
    expect(stubRun.stderr).not.toContain('cannot load');
  }, caseTimeout);

  it('rejects a staged .env file and a staged secret before commit', () => {
    const setupEnv = createHookRepo(true);
    writeFileSync(join(setupEnv.dir, '.env'), 'FOO=bar\n');
    setupEnv.git('add', '-f', '.env');
    const envRun = spawnSync('sh', [preCommitHook], { cwd: setupEnv.dir, encoding: 'utf8', env: hookEnv(setupEnv) });
    expect(envRun.status).toBe(1);
    expect(envRun.stderr).toContain('secret file');

    const setupSecret = createHookRepo(true);
    writeFileSync(join(setupSecret.dir, 'posts.txt'), `token = ghp_${'c'.repeat(sampleLength)}\n`);
    setupSecret.git('add', 'posts.txt');
    const secretRun = spawnSync('sh', [preCommitHook], { cwd: setupSecret.dir, encoding: 'utf8', env: hookEnv(setupSecret) });
    expect(secretRun.status).toBe(1);
    expect(secretRun.stderr).toContain('credential');
  }, caseTimeout);

  it('rejects a staged private name flagged by blog-screen', () => {
    const setup = createHookRepo(true);
    writeFileSync(join(setup.dir, 'draft.md'), 'FORBIDDEN_CLIENT and Fictional-Host\n');
    setup.git('add', 'draft.md');
    writeFileSync(join(setup.dir, 'draft.md'), 'clean working copy\n');

    const run = spawnSync('sh', [preCommitHook], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup) });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('client: private term detected');
    expect(run.stderr).toContain('host: private term detected');
    expect(run.stderr).not.toContain('FORBIDDEN_CLIENT');
    expect(run.stderr).not.toContain('Fictional-Host');
  }, caseTimeout);

  it('checks committed client and host names offline and without gh when BLOG_SCREEN_ALLOW_MISSING=1', () => {
    const setup = createHookRepo(true);
    rmSync(join(setup.bin, 'gh'));
    const envWithoutGh: NodeJS.ProcessEnv = {
      ...hookEnv(setup, true),
      PATH: pathWithoutExecutable(hookEnv(setup, true).PATH ?? '', 'gh', setup.outer),
    };
    writeFileSync(join(setup.dir, 'clean.md'), 'A plain note.\n');
    setup.git('add', 'clean.md');

    const offlineCheck = spawnSync(jitiBin, [screenScript, '--staged'], { cwd: setup.dir, encoding: 'utf8', env: envWithoutGh });
    expect(offlineCheck.status).toBe(0);
    expect(offlineCheck.stderr).toBe('');

    const allowedRun = spawnSync('sh', [preCommitHook], { cwd: setup.dir, encoding: 'utf8', env: envWithoutGh });
    expect(allowedRun.status).toBe(0);
    expect(allowedRun.stderr).toContain('BLOG_SCREEN_ALLOW_MISSING=1');

    writeFileSync(join(setup.dir, 'draft.md'), 'FORBIDDEN_CLIENT\n');
    setup.git('add', 'draft.md');
    const blockedOffline = spawnSync(jitiBin, [screenScript, '--staged'], { cwd: setup.dir, encoding: 'utf8', env: envWithoutGh });
    expect(blockedOffline.status).toBe(1);
    expect(blockedOffline.stderr).toContain('client: private term detected');

    const blockedPreCommit = spawnSync('sh', [preCommitHook], { cwd: setup.dir, encoding: 'utf8', env: envWithoutGh });
    expect(blockedPreCommit.status).toBe(1);
    expect(blockedPreCommit.stderr).toContain('client: private term detected');
  }, caseTimeout);
});

describe('the commit-msg hook', () => {
  it('accepts a clean conventional commit and rejects session URLs or credentials', () => {
    const setup = createHookRepo(false);
    const msgFile = join(setup.dir, 'COMMIT_EDITMSG');

    writeFileSync(msgFile, 'feat(screen): harden commit message hook\n');
    const ok = spawnSync('sh', [commitMsgHook, msgFile], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup) });
    expect(ok.status).toBe(0);

    writeFileSync(msgFile, `docs(posts): add draft\n\nClaude-Session: https://claude.ai/code/session_01${'A'.repeat(sampleLength)}\n`);
    const sessionFail = spawnSync('sh', [commitMsgHook, msgFile], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup) });
    expect(sessionFail.status).toBe(1);
    expect(sessionFail.stderr).toContain('Claude session URL');

    writeFileSync(msgFile, `chore: debug ghp_${'d'.repeat(sampleLength)}\n`);
    const credFail = spawnSync('sh', [commitMsgHook, msgFile], { cwd: setup.dir, encoding: 'utf8', env: hookEnv(setup) });
    expect(credFail.status).toBe(1);
    expect(credFail.stderr).toContain('credential');
  }, caseTimeout);
});

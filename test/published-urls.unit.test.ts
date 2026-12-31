import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadSources } from '../src/lib/load';
import { buildModel } from '../src/lib/model';
import { missingPublishedUrls, permanentUrlsFromDocs, permanentUrlsFromFiles, readContentFilesAtRef, requiredPublishedUrls, resolveBaselineRefs, servedUrlsFromDocs } from '../src/lib/published-urls';

const repoRoot = process.cwd();
const cli = join(repoRoot, 'scripts/check-urls.ts');
const jiti = join(repoRoot, 'node_modules/.bin/jiti');
const zeroSha = '0000000000000000000000000000000000000000';
const cliMilliseconds = 60_000;
const gitTestTimeout = 30_000;
const tempRoots: string[] = [];

function cleanGitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) {
      Reflect.deleteProperty(env, key);
    }
  }

  return env;
}

function makeRepo(files: Readonly<Record<string, string>>): {
  readonly commit: (message: string) => string;
  readonly git: (...args: readonly string[]) => string;
  readonly remove: (path: string) => void;
  readonly root: string;
  readonly write: (path: string, content: string) => void;
} {
  const root = mkdtempSync(join(tmpdir(), 'published-urls-'));
  tempRoots.push(root);
  const env: NodeJS.ProcessEnv = { ...cleanGitEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: readonly string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', env }).trim();
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const remove = (path: string): void => {
    rmSync(join(root, path), { force: true });
  };
  const commit = (message: string): string => {
    git('add', '-A');
    git('commit', '--no-verify', '-q', '-m', message);

    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  for (const [path, content] of Object.entries(files)) {
    write(path, content);
  }
  commit('initial');

  return { commit, git, remove, root, write };
}

function runCheck(root: string, explicitBase?: string): { readonly code: number | null; readonly stderr: string } {
  const env: NodeJS.ProcessEnv = { ...cleanGitEnv(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  if (explicitBase === undefined) {
    Reflect.deleteProperty(env, 'PUBLISHED_URLS_BASE');
  } else {
    env.PUBLISHED_URLS_BASE = explicitBase;
  }
  const result = spawnSync(jiti, [cli], { cwd: root, encoding: 'utf8', env });

  return { code: result.status, stderr: result.stderr };
}

function missingUrlsInRepo(root: string, explicitBase?: string): readonly string[] {
  const model = buildModel(loadSources(root).sources);

  return missingPublishedUrls(requiredPublishedUrls(root, explicitBase), servedUrlsFromDocs(model.docs));
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe('permanent URL derivation', () => {
  it('matches the live working tree model without invoking git', () => {
    const sources = loadSources(repoRoot).sources;
    const fromFiles = permanentUrlsFromFiles(sources.files);
    const fromDocs = permanentUrlsFromDocs(buildModel(sources).docs);

    expect(fromFiles.length).toBeGreaterThan(0);
    expect(fromFiles).toEqual(fromDocs);
  });

  it('includes published and unlisted posts and pages, slug filename URLs and redirectFrom, and excludes drafts and aliases', () => {
    const files = new Map<string, string>([
      ['posts/2026-01-01-draft.md', '---\ntitle: Draft\npublished: false\nredirectFrom: [old-draft]\n---\n# Draft\n'],
      ['posts/2026-01-02-listed.md', '---\ntitle: Listed\npublished: true\nslug: custom-listed\nredirectFrom: [older-listed]\naliases: [Search Term]\n---\n# Listed\n'],
      ['pages/guide.md', '---\ntitle: Guide\npublished: unlisted\nredirectFrom: [old-guide]\naliases: [Manual]\n---\n# Guide\n'],
      ['topics/ai.md', '---\ntitle: AI\npublished: true\n---\n# AI\n'],
      ['repos/owner/name.md', '---\ntitle: Repo\npublished: true\n---\n# Repo\n'],
      ['posts/README.md', '# Index\n'],
    ]);
    const model = buildModel({ files, repos: [] });
    const expected = ['/pages/guide/', '/pages/old-guide/', '/posts/custom-listed/', '/posts/listed/', '/posts/older-listed/'];

    expect(permanentUrlsFromFiles(files)).toEqual(expected);
    expect(permanentUrlsFromDocs(model.docs)).toEqual(expected);
    const served = servedUrlsFromDocs(model.docs);
    expect(served.has('/posts/search-term/')).toBe(true);
    expect(missingPublishedUrls([...expected, '/posts/gone/'], served)).toEqual(['/posts/gone/']);
  });
});

describe('git baseline resolution and batch reading', () => {
  it('reads multi-byte UTF-8 front matter and body accurately from git', () => {
    const text = '---\ntitle: Café naïve \u2014 £100\npublished: true\n---\n# Café naïve\n\nBody with 日本語 and 🚀 symbols.\n';
    const repo = makeRepo({ 'posts/2026-01-01-utf8.md': text, 'pages/about.md': '---\ntitle: Résumé\npublished: true\n---\n# Résumé\n\nΕλληνικά\n', 'topics/ignored.md': '---\ntitle: AI\npublished: true\n---\n# AI\n' });
    const files = readContentFilesAtRef(repo.root, 'HEAD');

    expect(files.get('posts/2026-01-01-utf8.md')).toBe(text);
    expect(files.get('pages/about.md')).toContain('Ελληνικά');
    expect(files.has('topics/ignored.md')).toBe(false);
  }, gitTestTimeout);

  it('requires origin/main, main or an explicit PUBLISHED_URLS_BASE', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    repo.git('checkout', '-q', '--detach', 'HEAD');
    repo.git('branch', '-D', 'main');

    expect(() => resolveBaselineRefs(repo.root)).toThrow(/origin\/main or main/);
    expect(() => resolveBaselineRefs(repo.root, zeroSha)).toThrow(/origin\/main or main/);
    expect(resolveBaselineRefs(repo.root, 'HEAD')).toEqual([repo.git('rev-parse', 'HEAD')]);
  }, gitTestTimeout);

  it('falls back to git resolution when PUBLISHED_URLS_BASE is all zeros', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    const head = repo.git('rev-parse', 'HEAD');

    expect(resolveBaselineRefs(repo.root, zeroSha)).toEqual([head]);
  }, gitTestTimeout);

  it('compares a feature branch against its merge-base with origin/main and ignores newer posts on origin/main', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    const base = repo.git('rev-parse', 'HEAD');
    repo.git('update-ref', 'refs/remotes/origin/main', base);
    repo.git('checkout', '-q', '-b', 'feature');
    repo.write('posts/2026-01-02-branch.md', '---\ntitle: Branch\npublished: true\n---\n# Branch\n');
    repo.commit('branch post');

    repo.git('checkout', '-q', 'main');
    repo.write('posts/2026-01-03-later.md', '---\ntitle: Later\npublished: true\n---\n# Later\n');
    const advanced = repo.commit('later main post');
    repo.git('update-ref', 'refs/remotes/origin/main', advanced);

    repo.git('checkout', '-q', 'feature');
    expect(resolveBaselineRefs(repo.root)).toEqual([base]);
    expect(requiredPublishedUrls(repo.root)).toEqual(['/posts/alpha/']);
  }, gitTestTimeout);

  it('checks HEAD and HEAD^1 when checked out directly on main', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    const first = repo.git('rev-parse', 'HEAD');
    repo.write('posts/2026-01-02-beta.md', '---\ntitle: Beta\npublished: true\n---\n# Beta\n');
    const second = repo.commit('beta');
    repo.git('update-ref', 'refs/remotes/origin/main', second);

    expect(resolveBaselineRefs(repo.root)).toEqual([second, first]);
    repo.remove('posts/2026-01-02-beta.md');
    expect(requiredPublishedUrls(repo.root)).toEqual(['/posts/alpha/', '/posts/beta/']);
  }, gitTestTimeout);
});

describe('the check-urls command', () => {
  it('fails a rename without redirectFrom and passes with redirectFrom or a slug override', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    repo.git('checkout', '-q', '-b', 'rename');
    repo.remove('posts/2026-01-01-alpha.md');
    repo.write('posts/2026-01-01-alpha-new.md', '---\ntitle: Alpha new\npublished: true\n---\n# Alpha new\n');
    repo.commit('broken rename');

    const failed = runCheck(repo.root);
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain('/posts/alpha/: missing');

    repo.write('posts/2026-01-01-alpha-new.md', '---\ntitle: Alpha new\npublished: true\nredirectFrom: [alpha]\n---\n# Alpha new\n');
    expect(runCheck(repo.root).code).toBe(0);

    repo.remove('posts/2026-01-01-alpha-new.md');
    repo.write('posts/2026-01-01-alpha.md', '---\ntitle: Alpha new\npublished: true\nslug: alpha-new\n---\n# Alpha new\n');
    expect(runCheck(repo.root).code).toBe(0);
  }, cliMilliseconds);

  it('fails a second rename that drops an earlier redirectFrom slug and passes when both are kept', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha-v2.md': '---\ntitle: Alpha v2\npublished: true\nredirectFrom: [alpha-v1]\n---\n# Alpha v2\n' });
    repo.git('checkout', '-q', '-b', 'rename-again');
    repo.remove('posts/2026-01-01-alpha-v2.md');
    repo.write('posts/2026-01-01-alpha-v3.md', '---\ntitle: Alpha v3\npublished: true\nredirectFrom: [alpha-v2]\n---\n# Alpha v3\n');
    repo.commit('drop v1');

    expect(missingUrlsInRepo(repo.root)).toEqual(['/posts/alpha-v1/']);

    repo.write('posts/2026-01-01-alpha-v3.md', '---\ntitle: Alpha v3\npublished: true\nredirectFrom: [alpha-v1, alpha-v2]\n---\n# Alpha v3\n');
    expect(missingUrlsInRepo(repo.root)).toEqual([]);
  }, gitTestTimeout);

  it('fails when a published post is unpublished or deleted', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    repo.git('checkout', '-q', '-b', 'withdraw');
    repo.write('posts/2026-01-01-alpha.md', '---\ntitle: Alpha\npublished: false\n---\n# Alpha\n');
    repo.commit('unpublish');
    expect(missingUrlsInRepo(repo.root)).toEqual(['/posts/alpha/']);

    repo.remove('posts/2026-01-01-alpha.md');
    repo.commit('delete');
    expect(missingUrlsInRepo(repo.root)).toEqual(['/posts/alpha/']);
  }, gitTestTimeout);

  it('allows publishing and then renaming or withdrawing a post on the same branch before merge', () => {
    const repo = makeRepo({ 'pages/home.md': '---\ntitle: Home\npublished: true\n---\n# Home\n' });
    repo.git('checkout', '-q', '-b', 'draft-cycle');
    repo.write('posts/2026-01-02-temp.md', '---\ntitle: Temp\npublished: true\n---\n# Temp\n');
    repo.commit('publish temp');
    repo.remove('posts/2026-01-02-temp.md');
    repo.commit('withdraw temp');

    expect(missingUrlsInRepo(repo.root)).toEqual([]);
  }, gitTestTimeout);

  it('catches a broken direct commit on main and an uncommitted deletion on main', () => {
    const repo = makeRepo({ 'posts/2026-01-01-alpha.md': '---\ntitle: Alpha\npublished: true\n---\n# Alpha\n' });
    repo.remove('posts/2026-01-01-alpha.md');
    expect(missingUrlsInRepo(repo.root)).toEqual(['/posts/alpha/']);

    repo.commit('delete directly on main');
    expect(missingUrlsInRepo(repo.root)).toEqual(['/posts/alpha/']);
  }, gitTestTimeout);
});

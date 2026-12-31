import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { createCommittedScreen, hostPatterns, isDistinctiveHost, loadPrivateRepoSlugs, withoutAllowedPhrases } from '../scripts/blog-screen';

const tempDirs: string[] = [];
const fileModeMask = 0o777;
const privateFileMode = 0o600;
const staleAgeSeconds = 90_000;
const millisecondsPerSecond = 1000;
const fixedNowMs = 1_800_000_000_000;
const fixedNowSeconds = fixedNowMs / millisecondsPerSecond;
const expectedCallsAfterInitial = 1;
const expectedCallsAfterRefresh = 2;
const expectedCallsAfterStale = 3;
const expectedCallsAfterMalformed = 4;

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { force: true, recursive: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'blog-screen-test-'));
  tempDirs.push(dir);

  return dir;
}

describe('allowed phrases', () => {
  const allow = ['word', 'Acme Widget'];

  it('are removed in any case', () => {
    expect(withoutAllowedPhrases('an ACME widget here', allow)).not.toMatch(/widget/iu);
  });

  it('leave the bare term and single-word entries in place', () => {
    expect(withoutAllowedPhrases('a widget and a word', allow)).toBe('a widget and a word');
  });
});

describe('host matching', () => {
  it('classifies distinctive and plain host names', () => {
    expect(isDistinctiveHost('Fictional-Host')).toBe(true);
    expect(isDistinctiveHost('box.internal')).toBe(true);
    expect(isDistinctiveHost('ab12')).toBe(true);
    expect(isDistinctiveHost('z9')).toBe(false);
    expect(isDistinctiveHost('orion')).toBe(false);
  });

  it('matches plain aliases case-sensitively and distinctive names case-insensitively', () => {
    const patterns = hostPatterns(['z9', 'orion', 'Fictional-Host'], new Set());
    const matches = (line: string): boolean => patterns.some((regex) => regex.test(line));

    expect(matches('Apple Z9 Max chip')).toBe(false);
    expect(matches('ran on z9')).toBe(true);
    expect(matches('ran on z9-macbook')).toBe(true);
    expect(matches('FICTIONAL-HOST build')).toBe(true);
    expect(matches('ran on orion')).toBe(true);
  });
});

describe('committed screen', () => {
  const screen = createCommittedScreen({
    allow: ['example-org', 'DGX Orion'],
    clients: ['ForbiddenClient', 'example-org'],
    hosts: ['z9', 'orion', 'Fictional-Host'],
  });

  it('screens clients and hosts offline, omits matched terms and honours allowed phrases', () => {
    expect(screen('Built on an Apple Z9 Max with a DGX Orion for example-org.\n')).toEqual([]);

    const findings = screen('forbiddenclient on orion and fictional-host\n');
    expect(findings.map((finding) => finding.rule)).toEqual(['client', 'host']);
    expect(JSON.stringify(findings)).not.toContain('forbiddenclient');
    expect(JSON.stringify(findings)).not.toContain('fictional-host');
  });
});

describe('private repository cache', () => {
  it('reuses a fresh cache, refreshes when stale or requested, rebuilds malformed JSON and writes mode 0600', () => {
    const cacheFile = join(makeTempDir(), 'private-repos.json');
    const fetchRepos = vi.fn(() => ['example/alpha', 'example/beta']);

    const first = loadPrivateRepoSlugs({ cacheFile, fetchRepos, now: fixedNowMs });
    expect(first).toEqual(['example/alpha', 'example/beta']);
    expect(fetchRepos).toHaveBeenCalledTimes(expectedCallsAfterInitial);
    expect(statSync(cacheFile).mode & fileModeMask).toBe(privateFileMode);
    expect(JSON.parse(readFileSync(cacheFile, 'utf8'))).toEqual({ repos: ['example/alpha', 'example/beta'] });

    utimesSync(cacheFile, fixedNowSeconds, fixedNowSeconds);
    const second = loadPrivateRepoSlugs({ cacheFile, fetchRepos, now: fixedNowMs });
    expect(second).toEqual(['example/alpha', 'example/beta']);
    expect(fetchRepos).toHaveBeenCalledTimes(expectedCallsAfterInitial);

    const refreshed = loadPrivateRepoSlugs({ cacheFile, fetchRepos, now: fixedNowMs, refresh: true });
    expect(refreshed).toEqual(['example/alpha', 'example/beta']);
    expect(fetchRepos).toHaveBeenCalledTimes(expectedCallsAfterRefresh);

    const pastSeconds = fixedNowSeconds - staleAgeSeconds;
    utimesSync(cacheFile, pastSeconds, pastSeconds);
    loadPrivateRepoSlugs({ cacheFile, fetchRepos, now: fixedNowMs });
    expect(fetchRepos).toHaveBeenCalledTimes(expectedCallsAfterStale);

    writeFileSync(cacheFile, '{broken');
    utimesSync(cacheFile, fixedNowSeconds, fixedNowSeconds);
    loadPrivateRepoSlugs({ cacheFile, fetchRepos, now: fixedNowMs });
    expect(fetchRepos).toHaveBeenCalledTimes(expectedCallsAfterMalformed);
  });
});

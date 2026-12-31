import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { ScreenFinding } from '../src/lib/content-screen';

const names = z.array(z.string().min(1));
const configSchema = z.object({ allow: names.default([]), clients: names, hosts: names });
const repoCacheSchema = z.object({ repos: z.array(z.string().min(1)) });
/* Read at run time, not imported, so that a checkout without the directory's contents (an uninitialised submodule) still typechecks and imports; screening itself then fails. */
const committedConfig = join(dirname(fileURLToPath(import.meta.url)), '..', 'sensitive', 'sensitive.json');
const timeout = 120_000;
const maxBuffer = 67_108_864;
const minDigitHostLength = 4;
const minBareRepoNameLength = 4;
const bareNameOffset = 1;
const firstLine = 1;
const hoursPerDay = 24;
const minutesPerHour = 60;
const secondsPerMinute = 60;
const msPerSecond = 1000;
const cacheMaxAgeMs = hoursPerDay * minutesPerHour * secondsPerMinute * msPerSecond;
const privateFileMode = 0o600;
const machineSuffix = '-(?:macbook|mac|laptop|desktop|server|host|node|workstation)(?![A-Za-z0-9_])';
const bareRepoNamePattern = new RegExp(`^[a-z0-9].{${String(minBareRepoNameLength - bareNameOffset)},}$`, 'iu');

/** Client, host and allow lists committed to the repository or overridden via `BLOG_SCREEN_CONFIG`. */
export interface BlogScreenConfig {
  readonly allow: readonly string[];
  readonly clients: readonly string[];
  readonly hosts: readonly string[];
}

/** Options controlling cached private-repository enumeration. */
export interface PrivateRepoCacheOptions {
  readonly cacheFile?: string;
  readonly fetchRepos?: () => readonly string[];
  readonly now?: number;
  readonly refresh?: boolean;
}

function escapeRegExp(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function pattern(terms: readonly string[], allowed: ReadonlySet<string>): RegExp | undefined {
  const escaped = [...new Set(terms)]
    .filter((term) => !allowed.has(term.toLowerCase()))
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp);

  return escaped.length === 0 ? undefined : new RegExp(`(?<![a-z0-9_-])(?:${escaped.join('|')})(?![a-z0-9_-])`, 'iu');
}

/**
 * Whether a host name is distinctive enough to match case-insensitively anywhere outside word characters.
 * Short aliases and plain words match case-sensitively and with stricter neighbours so terms such as chip names pass.
 * @param name - Host name or alias.
 * @returns True when the name holds a hyphen or dot, or is at least four characters with a digit.
 */
export function isDistinctiveHost(name: string): boolean {
  return name.includes('-') || name.includes('.') || (name.length >= minDigitHostLength && /\d/u.test(name));
}

/**
 * Builds the regular expressions for fleet host names, mirroring `fleet_ident_check.py` in the personal agents repository.
 * @param hosts - Host names and aliases.
 * @param allowed - Lower-case single-term allow list.
 * @returns Compiled distinctive (case-insensitive) and plain (case-sensitive) host patterns.
 */
export function hostPatterns(hosts: readonly string[], allowed: ReadonlySet<string>): readonly RegExp[] {
  const remaining = [...new Set(hosts)].filter((name) => !allowed.has(name.toLowerCase()));
  const distinctive = remaining
    .filter(isDistinctiveHost)
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp);
  const plain = remaining
    .filter((name) => !isDistinctiveHost(name))
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp);
  const compiled: RegExp[] = [];
  if (distinctive.length > 0) {
    compiled.push(new RegExp(`(?<![A-Za-z0-9_])(?:${distinctive.join('|')})(?![A-Za-z0-9_])`, 'iu'));
  }
  if (plain.length > 0) {
    compiled.push(new RegExp(`(?<![A-Za-z0-9_/.\\-\\[])(?:${plain.join('|')})(?:(?=${machineSuffix})|(?![A-Za-z0-9_/\\-]|\\.(?!local\\b|lan\\b)[A-Za-z0-9]))`, 'u'));
  }

  return compiled;
}

/**
 * A line with each allowed phrase removed, so a public name that contains a screened term passes while the bare term is still screened.
 * @param line - One line of text.
 * @param allow - The allow list; only its entries with a space are phrases.
 * @returns The line without them.
 */
export function withoutAllowedPhrases(line: string, allow: readonly string[]): string {
  return allow.filter((entry) => entry.includes(' ')).reduce((rest, phrase) => rest.replace(new RegExp(escapeRegExp(phrase), 'giu'), ' '), line);
}

/**
 * Reads the committed screening configuration from `sensitive/sensitive.json`, or from `BLOG_SCREEN_CONFIG` when set.
 * @returns Validated client, host and allow lists.
 * @throws When the file is missing, unreadable or not a valid configuration.
 */
export function loadBlogScreenConfig(): BlogScreenConfig {
  return configSchema.parse(JSON.parse(readFileSync(process.env.BLOG_SCREEN_CONFIG ?? committedConfig, 'utf8')));
}

/**
 * Compiles the offline screen covering committed client and host names without calling GitHub.
 * @param config - Screening configuration holding `allow`, `clients` and `hosts`.
 * @returns Line scanner returning redacted findings.
 */
export function createCommittedScreen(config: BlogScreenConfig): (text: string) => readonly ScreenFinding[] {
  const allowed = new Set(config.allow.map((term) => term.toLowerCase()));
  const clientPattern = pattern(config.clients, allowed);
  const compiledHosts = hostPatterns(config.hosts, allowed);

  return (text) => {
    const findings: ScreenFinding[] = [];
    for (const [index, written] of text.split('\n').entries()) {
      const line = withoutAllowedPhrases(written, config.allow);
      if (clientPattern?.test(line) === true) {
        findings.push({ file: '[private source]', line: index + firstLine, message: 'private term detected', rule: 'client' });
      }
      if (compiledHosts.some((regex) => regex.test(line))) {
        findings.push({ file: '[private source]', line: index + firstLine, message: 'private term detected', rule: 'host' });
      }
    }

    return findings;
  };
}

/**
 * Resolves the shared XDG cache path holding private GitHub repository slugs.
 * @returns Absolute path under `$XDG_CACHE_HOME/blog-screen/private-repos.json` (else `~/.cache`).
 */
export function privateReposCachePath(): string {
  const xdgCache = process.env.XDG_CACHE_HOME;
  const base = xdgCache !== undefined && xdgCache !== '' ? xdgCache : join(homedir(), '.cache');

  return join(base, 'blog-screen', 'private-repos.json');
}

function fetchPrivateRepoSlugs(): readonly string[] {
  const output = execFileSync('gh', ['api', '--paginate', 'user/repos?visibility=private&per_page=100', '--jq', '.[].full_name'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
    maxBuffer,
  });
  const slugs = [...new Set(output.split('\n').map((line) => line.trim().toLowerCase()).filter((line) => line !== ''))].sort();
  if (slugs.some((slug) => !slug.includes('/'))) {
    throw new Error('unexpected gh repository list output');
  }

  return slugs;
}

function readCachedSlugs(cacheFile: string, now: number): readonly string[] | undefined {
  if (!existsSync(cacheFile)) {
    return undefined;
  }
  try {
    const age = now - statSync(cacheFile).mtimeMs;
    if (age >= cacheMaxAgeMs) {
      return undefined;
    }

    return repoCacheSchema.parse(JSON.parse(readFileSync(cacheFile, 'utf8'))).repos;
  } catch {
    return undefined;
  }
}

function writeCachedSlugs(cacheFile: string, repos: readonly string[]): void {
  mkdirSync(dirname(cacheFile), { recursive: true });
  const tempFile = `${cacheFile}.${String(process.pid)}.tmp`;
  writeFileSync(tempFile, JSON.stringify({ repos }), { encoding: 'utf8', mode: privateFileMode });
  chmodSync(tempFile, privateFileMode);
  renameSync(tempFile, cacheFile);
}

/**
 * Loads private GitHub repository slugs (`owner/name`, lower-case, sorted) from the shared mode-0600 cache, refreshing via `gh` when stale, malformed or requested.
 * @param options - Optional cache location, clock, refresh flag and fetcher override for tests.
 * @returns Sorted lower-case `owner/name` slugs.
 */
export function loadPrivateRepoSlugs(options: PrivateRepoCacheOptions = {}): readonly string[] {
  const cacheFile = options.cacheFile ?? privateReposCachePath();
  const now = options.now ?? Date.now();
  const refresh = options.refresh ?? process.env.BLOG_SCREEN_REFRESH === '1';
  if (!refresh) {
    const cached = readCachedSlugs(cacheFile, now);
    if (cached !== undefined) {
      return cached;
    }
  }
  const slugs = (options.fetchRepos ?? fetchPrivateRepoSlugs)();
  writeCachedSlugs(cacheFile, slugs);

  return slugs;
}

/**
 * Compiles the live screen for private GitHub repository slugs (blocking) and bare repository names (advisory stderr count).
 * @param allow - Allow list holding single terms and multi-word phrases.
 * @param slugs - Lower-case `owner/name` private repository slugs.
 * @returns Line scanner returning redacted findings.
 */
export function createPrivateRepoScreen(allow: readonly string[], slugs: readonly string[]): (text: string) => readonly ScreenFinding[] {
  const allowed = new Set(allow.map((term) => term.toLowerCase()));
  const fullPattern = pattern(slugs, allowed);
  const advisory = pattern(
    slugs.map((slug) => slug.slice(slug.indexOf('/') + bareNameOffset)).filter((name) => bareRepoNamePattern.test(name)),
    allowed,
  );
  let advisories = 0;
  process.once('exit', () => {
    if (advisories > 0) {
      process.stderr.write(`blog-screen: ${String(advisories)} advisory lines matching bare repository names\n`);
    }
  });

  return (text) => {
    const findings: ScreenFinding[] = [];
    for (const [index, written] of text.split('\n').entries()) {
      const line = withoutAllowedPhrases(written, allow);
      if (fullPattern?.test(line) === true) {
        findings.push({ file: '[private source]', line: index + firstLine, message: 'private term detected', rule: 'private repository' });
      }
      if (advisory?.test(line) === true) {
        advisories += bareNameOffset;
      }
    }

    return findings;
  };
}

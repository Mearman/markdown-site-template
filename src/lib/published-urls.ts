import { execFileSync } from 'node:child_process';

import matter from 'gray-matter';
import { z } from 'zod';

import { siteConfig } from '../site.config';
import { isPublished } from './model';
import type { Doc } from './model';
import { locate, replaceLastSegment, resolveLocation, urlFor } from './paths';

const decimalRadix = 10;
const lineFeedByte = 0x0a;
const maxGitBuffer = 268_435_456;
const zeroSha = /^0+$/u;
const defaultBaseRefs = ['origin/main', 'main'] as const;

const urlFrontMatter = z.object({
  published: z.union([z.boolean(), z.literal('unlisted')]).default(false),
  redirectFrom: z.array(z.string()).default([]),
  slug: z.string().optional(),
});

interface TreeBlob {
  readonly oid: string;
  readonly path: string;
}

function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) {
      Reflect.deleteProperty(env, key);
    }
  }

  return env;
}

function gitText(root: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', env: gitEnv(), maxBuffer: maxGitBuffer, stdio: ['ignore', 'pipe', 'pipe'] });
}

function gitBuffer(root: string, args: readonly string[], input: string): Buffer {
  return execFileSync('git', args, { cwd: root, env: gitEnv(), input, maxBuffer: maxGitBuffer, stdio: ['pipe', 'pipe', 'pipe'] });
}

function tryResolveCommit(root: string, ref: string): string | undefined {
  try {
    const resolved = gitText(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();

    return resolved === '' ? undefined : resolved;
  } catch {
    return undefined;
  }
}

function isUrlBearingKind(path: string): boolean {
  const located = locate(path);

  return located?.kind === 'post' || located?.kind === 'page';
}

interface PermanentUrlInput {
  readonly currentUrl: string;
  readonly fileSlug: string;
  readonly fileUrl: string;
  readonly kind: 'page' | 'post';
  readonly redirectFrom: readonly string[];
}

function addPermanentUrls(target: Set<string>, input: PermanentUrlInput): void {
  target.add(input.currentUrl);
  if (input.currentUrl !== input.fileUrl) {
    target.add(input.fileUrl);
  }
  for (const former of input.redirectFrom) {
    target.add(urlFor(input.kind, replaceLastSegment(input.fileSlug, former)));
  }
}

/**
 * Derives the published URLs and non-alias redirects (`slug` filename overrides and `redirectFrom`) from raw markdown files. Uses only those three front-matter fields so unrelated schema changes on a branch never break reading an older commit.
 * @param files - Map of repo-relative markdown paths to file text.
 * @returns Sorted, unique site URLs that must remain reachable.
 * @throws Error - when a post or page has invalid `published`, `slug` or `redirectFrom` front matter.
 */
export function permanentUrlsFromFiles(files: ReadonlyMap<string, string>): readonly string[] {
  const urls = new Set<string>();
  for (const [path, text] of files) {
    if (!isUrlBearingKind(path)) {
      continue;
    }
    const parsed = urlFrontMatter.safeParse(matter(text).data);
    if (!parsed.success) {
      const detail = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
      throw new Error(`${path}: invalid URL front matter (${detail})`);
    }
    if (parsed.data.published === false) {
      continue;
    }
    const resolved = resolveLocation(path, parsed.data.slug);
    if (resolved === undefined || (resolved.kind !== 'post' && resolved.kind !== 'page')) {
      continue;
    }
    addPermanentUrls(urls, {
      currentUrl: resolved.url,
      fileSlug: resolved.fileSlug,
      fileUrl: resolved.fileUrl,
      kind: resolved.kind,
      redirectFrom: parsed.data.redirectFrom,
    });
  }

  return [...urls].filter((url) => !siteConfig.retiredUrls.includes(url)).sort();
}

/**
 * Derives the published URLs and non-alias redirects (`slug` filename overrides and `redirectFrom`) from validated model documents. Aliases are excluded so changing a search alias never looks like a broken permanent URL.
 * @param docs - Model documents.
 * @returns Sorted, unique site URLs that must remain reachable.
 */
export function permanentUrlsFromDocs(docs: readonly Doc[]): readonly string[] {
  const urls = new Set<string>();
  for (const doc of docs) {
    if (!isPublished(doc) || (doc.kind !== 'post' && doc.kind !== 'page')) {
      continue;
    }
    addPermanentUrls(urls, {
      currentUrl: doc.url,
      fileSlug: doc.fileSlug,
      fileUrl: urlFor(doc.kind, doc.fileSlug),
      kind: doc.kind,
      redirectFrom: doc.data.redirectFrom,
    });
  }

  return [...urls].filter((url) => !siteConfig.retiredUrls.includes(url)).sort();
}

/**
 * Collects every site URL served by published posts and pages, including all redirects and aliases.
 * @param docs - Model documents.
 * @returns Set of served site paths.
 */
export function servedUrlsFromDocs(docs: readonly Doc[]): ReadonlySet<string> {
  const urls = new Set<string>();
  for (const doc of docs) {
    if (!isPublished(doc) || (doc.kind !== 'post' && doc.kind !== 'page')) {
      continue;
    }
    urls.add(doc.url);
    for (const redirect of doc.redirects) {
      urls.add(redirect);
    }
  }

  return urls;
}

/**
 * Finds required published URLs that are absent from the served URL set.
 * @param required - URLs that must remain reachable.
 * @param served - URLs served directly or via redirect.
 * @returns Sorted, unique missing URLs.
 */
export function missingPublishedUrls(required: readonly string[], served: ReadonlySet<string>): readonly string[] {
  return [...new Set(required)].filter((url) => !served.has(url)).sort();
}

/**
 * Chooses the baseline commits whose published URLs the working tree must preserve. An explicit non-zero `PUBLISHED_URLS_BASE` wins. Otherwise a feature branch compares with its merge base against `origin/main` (or `main`), and a checkout directly on that default branch compares with both `HEAD` and `HEAD^1` so uncommitted edits and direct commits are both checked.
 * @param root - Absolute path of the repository root.
 * @param explicitBase - Optional commitish from `PUBLISHED_URLS_BASE`.
 * @returns Commit SHAs whose published URLs form the required set.
 * @throws Error - when an explicit base does not resolve or neither `origin/main` nor `main` exists.
 */
export function resolveBaselineRefs(root: string, explicitBase?: string): readonly string[] {
  const trimmed = explicitBase?.trim();
  if (trimmed !== undefined && trimmed !== '' && !zeroSha.test(trimmed)) {
    const resolved = tryResolveCommit(root, trimmed);
    if (resolved === undefined) {
      throw new Error(`PUBLISHED_URLS_BASE "${trimmed}" does not resolve to a commit`);
    }

    return [resolved];
  }
  const defaultRef = defaultBaseRefs.find((ref) => tryResolveCommit(root, ref) !== undefined);
  if (defaultRef === undefined) {
    throw new Error('cannot find origin/main or main to compare published URLs against; fetch origin/main or set PUBLISHED_URLS_BASE');
  }
  const base = gitText(root, ['merge-base', defaultRef, 'HEAD']).trim();
  const head = gitText(root, ['rev-parse', 'HEAD']).trim();
  if (base !== head) {
    return [base];
  }
  const parent = tryResolveCommit(root, 'HEAD^1');

  return parent === undefined ? [head] : [head, parent];
}

function parseTreeBlobs(output: string): readonly TreeBlob[] {
  const blobs: TreeBlob[] = [];
  for (const entry of output.split('\0')) {
    if (entry === '') {
      continue;
    }
    const tab = entry.indexOf('\t');
    if (tab === -1) {
      continue;
    }
    const [, type, oid] = entry.slice(0, tab).split(' ');
    const path = entry.slice(tab + 1);
    if (type !== 'blob' || oid === undefined || !path.endsWith('.md') || !isUrlBearingKind(path)) {
      continue;
    }
    blobs.push({ oid, path });
  }

  return blobs;
}

/**
 * Reads every post and page markdown file at a git commit using a single batched `git cat-file --batch` call with byte-accurate slicing.
 * @param root - Absolute path of the repository root.
 * @param ref - Git commit or ref to read.
 * @returns Map of repo-relative markdown paths to UTF-8 text.
 * @throws Error - when `git cat-file --batch` returns unexpected framing or a missing blob.
 */
export function readContentFilesAtRef(root: string, ref: string): ReadonlyMap<string, string> {
  const listing = gitText(root, ['ls-tree', '-r', '-z', ref, '--', 'posts', 'pages']);
  if (listing === '') {
    return new Map();
  }
  const blobs = parseTreeBlobs(listing);
  if (blobs.length === 0) {
    return new Map();
  }
  const output = gitBuffer(root, ['cat-file', '--batch'], blobs.map((blob) => `${blob.oid}\n`).join(''));
  const files = new Map<string, string>();
  let offset = 0;
  for (const blob of blobs) {
    const newline = output.indexOf(lineFeedByte, offset);
    if (newline === -1) {
      throw new Error(`git cat-file --batch truncated header for ${blob.path} at ${ref}`);
    }
    const header = output.subarray(offset, newline).toString('utf8');
    const [oid, type, sizeText] = header.split(' ');
    if (oid !== blob.oid || type !== 'blob' || sizeText === undefined || !/^\d+$/u.test(sizeText)) {
      throw new Error(`git cat-file --batch returned unexpected header "${header}" for ${blob.path} at ${ref}`);
    }
    const byteLength = Number.parseInt(sizeText, decimalRadix);
    const bodyStart = newline + 1;
    const bodyEnd = bodyStart + byteLength;
    if (bodyEnd >= output.length || output[bodyEnd] !== lineFeedByte) {
      throw new Error(`git cat-file --batch truncated body for ${blob.path} at ${ref}`);
    }
    files.set(blob.path, output.subarray(bodyStart, bodyEnd).toString('utf8'));
    offset = bodyEnd + 1;
  }
  if (offset !== output.length) {
    throw new Error(`git cat-file --batch returned unexpected trailing bytes at ${ref}`);
  }

  return files;
}

/**
 * Computes the union of required published URLs across the resolved git baseline commits, less the ones the site configuration retires.
 * @param root - Absolute path of the repository root.
 * @param explicitBase - Optional commitish from `PUBLISHED_URLS_BASE`.
 * @returns Sorted, unique URLs the working tree must preserve.
 */
export function requiredPublishedUrls(root: string, explicitBase?: string): readonly string[] {
  const urls = new Set<string>();
  for (const ref of resolveBaselineRefs(root, explicitBase)) {
    for (const url of permanentUrlsFromFiles(readContentFilesAtRef(root, ref))) {
      urls.add(url);
    }
  }

  return [...urls].filter((url) => !siteConfig.retiredUrls.includes(url)).sort();
}

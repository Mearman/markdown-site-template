import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { externalTitlesSchema } from './external';
import type { Sources } from './model';

// Build and tool output folders: their files are not content, and `.turbo` and `.next` are written to while the walk runs, so a listed temporary file can be gone by the time it is stat-ed.
const skipDirectories = new Set(['.git', '.next', '.turbo', 'node_modules', 'out']);

/** Where `pnpm titles` keeps the fetched external page titles, relative to the repository root: under `node_modules/.cache`, which is never committed and which the content loader never reads as content. */
export const fetchedDataDirectory = 'node_modules/.cache/site-data';

/* Titles from a JSON object file, or none when the file does not exist. */
function readTitles(path: string): Readonly<Record<string, string>> {
  return existsSync(path) ? externalTitlesSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) : {};
}

function walk(root: string, directory: string): string[] {
  return readdirSync(directory)
    .sort()
    .flatMap((entry) => {
      const absolute = join(directory, entry);
      if (statSync(absolute).isDirectory()) {
        return skipDirectories.has(entry) ? [] : walk(root, absolute);
      }

      return [relative(root, absolute).split(sep).join('/')];
    });
}

function readJsonArray(root: string, path: string, present: ReadonlySet<string>): unknown[] {
  if (!present.has(path)) {
    return [];
  }
  const parsed: unknown = JSON.parse(readFileSync(join(root, path), 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new TypeError(`${path} must be a JSON array`);
  }

  return parsed;
}

export interface Loaded {
  /* External page titles fetched by `pnpm titles` into the uncommitted cache; `data/references.json` titles take precedence over these. */
  readonly externalTitles: ReadonlyMap<string, string>;
  /* Parsed `data/references.json` (CSL JSON), or an empty array. */
  readonly references: readonly unknown[];
  /* Every file in the repository outside build and dependency folders, repo-relative. */
  readonly allFiles: ReadonlySet<string>;
  readonly sources: Sources;
}

/* Whether a file is one the site is built from: content and data, the code under app/ and src/, and the configuration that compiles it. Anything else in the tree, such as a log a dev server writes, is not. */
function buildsTheSite(path: string): boolean {
  return path.endsWith('.md') || /^(?:app|data|src)\//u.test(path) || path === 'next.config.ts' || path === 'package.json';
}

/**
 * Fingerprints the files the site is built from (content, data, code and its configuration) by path, size and modification time, without reading any file.
 * @param root - Absolute path of the repository root.
 * @returns A hex digest that changes when any of those files is added, removed or changed.
 */
export function treeFingerprint(root: string): string {
  const hash = createHash('sha256');
  for (const path of walk(root, root).filter(buildsTheSite).sort()) {
    const { mtimeMs, size } = statSync(join(root, path));
    hash.update(`${path}\0${String(size)}\0${String(mtimeMs)}\n`);
  }

  return hash.digest('hex');
}

/**
 * Reads the content tree from disk.
 * @param root - Absolute path of the repository root.
 * @returns Every file path, the markdown text of each file, the references and the external page titles.
 */
export function loadSources(root: string): Loaded {
  const listed = walk(root, root);
  const allFiles = new Set(listed);
  const files = new Map<string, string>();
  for (const path of listed) {
    if (path.endsWith('.md')) {
      files.set(path, readFileSync(join(root, path), 'utf8'));
    }
  }

  return {
    allFiles,
    externalTitles: new Map(Object.entries(readTitles(join(root, fetchedDataDirectory, 'external-titles.json')))),
    references: readJsonArray(root, 'data/references.json', allFiles),
    sources: {
      files,
      repos: readJsonArray(root, 'data/repos.json', allFiles),
    },
  };
}

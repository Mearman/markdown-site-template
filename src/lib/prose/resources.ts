/* Reads the committed word lists and builds the dictionary the prose rules use. The only file system access of the prose checker apart from reading the documents; the rules themselves are pure. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import dictionary from 'dictionary-en-gb';
import nspell from 'nspell';

import { americanismsPath, readAmericanisms } from './americanisms';
import { banListPath, banListSchema } from './ban-list';
import type { BanEntry } from './ban-list';
import type { ArticleExceptions, Resources } from './check';
import { locate } from '../paths';

export const allowlistPath = 'data/prose/allowlist.txt';
export const articleExceptionsPath = 'data/prose/article-exceptions.txt';
export const participlesPath = 'data/prose/participles.txt';

/**
 * The lines of a word list, without comment lines (starting with `#`) and blank lines.
 * @param text - The file.
 * @returns Its entries in file order.
 */
export function listEntries(text: string): readonly string[] {
  return text.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * Reads the article exceptions list: a word or a stem and its article per line.
 * @param text - The file.
 * @returns The words and stems with the article each takes.
 * @throws Error - when a line is not a word or stem followed by "a" or "an".
 */
export function readArticleExceptions(text: string): ArticleExceptions {
  const words = new Map<string, 'a' | 'an'>();
  const stems = new Map<string, 'a' | 'an'>();
  for (const line of listEntries(text)) {
    const [entry, article, ...rest] = line.split(' ');
    if (entry === undefined || (article !== 'a' && article !== 'an') || rest.length > 0) {
      throw new Error(`${articleExceptionsPath}: "${line}" is not a word or stem followed by "a" or "an"`);
    }
    if (entry.endsWith('*')) {
      stems.set(entry.slice(0, -1), article);
    } else {
      words.set(entry, article);
    }
  }

  return { stems, words };
}

/**
 * The en-GB Hunspell dictionary as an nspell checker.
 * @returns The checker.
 */
export function englishSpeller(): ReturnType<typeof nspell> {
  const decoder = new TextDecoder();

  return nspell(decoder.decode(dictionary.aff), decoder.decode(dictionary.dic));
}

/**
 * A spell checker over the en-GB Hunspell dictionary and the allowlist, remembering each answer.
 * @param allowlist - Words accepted as written; a lower-case entry also accepts the word with a capital first letter.
 * @returns Whether a word is spelled correctly.
 */
export function spellChecker(allowlist: readonly string[]): (word: string) => boolean {
  const speller = englishSpeller();
  const allowed = new Set(allowlist);
  const known = new Map<string, boolean>();

  return (word) => {
    const cached = known.get(word);
    if (cached !== undefined) {
      return cached;
    }
    const lowered = `${word[0]?.toLowerCase() ?? ''}${word.slice(1)}`;
    const answer = allowed.has(word) || allowed.has(lowered) || speller.correct(word);
    known.set(word, answer);

    return answer;
  };
}

/**
 * Reads every word list from a checkout.
 * @param root - The repository root.
 * @returns The resources the rules take.
 */
export function loadResources(root: string): Resources {
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  const banList: readonly BanEntry[] = banListSchema.parse(JSON.parse(read(banListPath)));
  const allowlist: ReadonlySet<string> = new Set(listEntries(read(allowlistPath)));

  return {
    americanisms: readAmericanisms(read(americanismsPath)),
    articleExceptions: readArticleExceptions(read(articleExceptionsPath)),
    banList,
    isAllowlisted: (token) => allowlist.has(token),
    isKnown: spellChecker([...allowlist]),
    participles: new Set(listEntries(read(participlesPath))),
  };
}

/** The README at the root, which is also CLAUDE.md and AGENTS.md: the repository's own prose, checked with the content. */
export const readmePath = 'README.md';

const docsPath = /^docs\/.+\.md$/u;

/**
 * Whether the prose checker reads a file: a post, page, topic or repository note, the root README or a maintainer document under `docs/`.
 * @param path - A repo-relative path with forward slashes.
 * @returns Whether it is checked.
 */
export function isProseFile(path: string): boolean {
  return path === readmePath || docsPath.test(path) || locate(path) !== undefined;
}

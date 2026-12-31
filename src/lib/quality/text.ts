/* Text measures the slug and title checks share. Pure functions of their input, with no locale-dependent or platform API, so they give the same answer everywhere. */

import { stopWords } from './words';

/**
 * The words a title or slug is matched on: lower case, accents folded to their base letter, apostrophes dropped so a possessive stays one word, and split on every other character that is not a letter or digit.
 * @param text - Any text.
 * @returns The ASCII words, in order; empty for text with none.
 */
export function matchWords(text: string): readonly string[] {
  return text
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/['\u2019]/gu, '')
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== '');
}

/**
 * The words of a title as written: split on white space, with the punctuation around each word removed and the punctuation inside it (a hyphen, a dot, an apostrophe) kept, so a compound stays one word.
 * @param title - A title.
 * @returns The written words, in order.
 */
export function writtenWords(title: string): readonly string[] {
  return title
    .split(/\s+/u)
    .map((word) => word.replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => word !== '');
}

/**
 * Whether a word is a function word rather than a content word.
 * @param word - A word in any case.
 * @returns True for an article, preposition, conjunction, pronoun, determiner or auxiliary verb.
 */
export function isStopWord(word: string): boolean {
  return stopWords.has(word.toLowerCase());
}

/**
 * The content words of a text, in order: its match words without the function words.
 * @param text - Any text.
 * @returns The content words.
 */
export function contentWords(text: string): readonly string[] {
  return matchWords(text).filter((word) => !isStopWord(word));
}

/**
 * The head of a title: the part up to the first colon or question mark followed by more text, which is what a reader scanning a list or a search result takes in first; the whole title when it has neither. A question keeps its question mark.
 * @param title - A title.
 * @returns The head, trimmed.
 */
export function titleHead(title: string): string {
  const cut = /[:?]\s/u.exec(title);

  return (cut === null ? title : title.slice(0, cut[0].startsWith('?') ? cut.index + 1 : cut.index)).trim();
}

/* Tokens and sentences of a prose segment, found by fixed patterns so the same text always splits the same way. */

import { placeholder } from './extract';

export type TokenShape = 'acronym' | 'compound' | 'identifier' | 'placeholder' | 'word';

/** A run of word characters, with the punctuation that can join one (`'`, `.`, `-`, `/`, `@`, `:`) when it sits between two of them. */
export interface Token {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /**
   * `word`: letters with at most an apostrophe, checked for spelling. `compound`: words joined by hyphens, such as `well-known` or a kebab-case name, whose parts are checked only against the Americanism list. `acronym`: two or more capitals, an abbreviation and not a dictionary word. `identifier`: anything with a digit, an underscore, a dot, a slash, an at sign, a colon or an inner capital (`camelCase`, `GitHub`), so a file name, path, version, handle or name from code. `placeholder`: an excluded inline span.
   */
  readonly shape: TokenShape;
}

const tokenPattern = new RegExp(`${placeholder}|[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_]|['\u2019.\\-/@:](?=[\\p{L}\\p{N}_]))*`, 'gu');
const identifierPattern = /[\p{N}_./@:]|\p{Ll}\p{Lu}/u;
const acronymPattern = /^\p{Lu}{2,}(?:s|['\u2019](?:s|d))?$/u;
const wordPattern = /^\p{L}+(?:['\u2019]\p{L}+)*$/u;

function shapeOf(text: string): TokenShape {
  if (text === placeholder) {
    return 'placeholder';
  }
  if (identifierPattern.test(text)) {
    return 'identifier';
  }
  if (text.includes('-')) {
    return 'compound';
  }
  if (acronymPattern.test(text)) {
    return 'acronym';
  }

  return wordPattern.test(text) ? 'word' : 'identifier';
}

/**
 * Splits text into tokens.
 * @param text - A segment's text.
 * @returns Its tokens in order.
 */
export function tokenise(text: string): readonly Token[] {
  return [...text.matchAll(tokenPattern)].map((match) => ({ end: match.index + match[0].length, shape: shapeOf(match[0]), start: match.index, text: match[0] }));
}

/** Words that end in a full stop without ending a sentence. */
export const abbreviations: ReadonlySet<string> = new Set(['al', 'approx', 'cf', 'dr', 'e.g', 'eg', 'etc', 'fig', 'i.e', 'ie', 'inc', 'ltd', 'mr', 'mrs', 'ms', 'no', 'p', 'pp', 'prof', 'sr', 'st', 'vol', 'vs']);

/** A sentence of a segment, by character range. */
export interface Sentence {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const terminator = /[.!?]+["'\u201D\u2019)\]]*(?=\s+|$)/gu;
const nextStarts = /^\s+["'\u201C\u2018([]*[\p{Lu}\p{N}\uFFFC]/u;

/**
 * Splits a segment into sentences. A sentence ends at a run of `.`, `!` or `?` (and any closing quotation mark or bracket after it) that is followed by the end of the text, or by white space and a capital, a digit or an excluded span, unless the word before the full stop is in `abbreviations`.
 * @param text - A segment's text.
 * @returns Its sentences, each trimmed.
 */
export function sentences(text: string): readonly Sentence[] {
  const found: Sentence[] = [];
  let start = 0;
  for (const match of text.matchAll(terminator)) {
    const end = match.index + match[0].length;
    const before = /(?<word>[\p{L}.]+)$/u.exec(text.slice(start, match.index))?.groups?.word?.toLowerCase();
    const atEnd = text.slice(end).trim() === '';
    if (!atEnd && (!nextStarts.test(text.slice(end)) || (match[0].startsWith('.') && before !== undefined && abbreviations.has(before)))) {
      continue;
    }
    found.push(...sentenceAt(text, start, end));
    start = end;
  }
  found.push(...sentenceAt(text, start, text.length));

  return found;
}

function sentenceAt(text: string, start: number, end: number): readonly Sentence[] {
  const raw = text.slice(start, end);
  const leading = raw.length - raw.trimStart().length;
  const trimmed = raw.trim();

  return trimmed === '' ? [] : [{ end: start + leading + trimmed.length, start: start + leading, text: trimmed }];
}

/**
 * The words of a span for the length metrics: every token, an excluded span counting as one word.
 * @param text - Any text.
 * @returns How many words it has.
 */
export function wordCount(text: string): number {
  return tokenise(text).length;
}

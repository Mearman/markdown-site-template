/* American spellings and their British (en-GB, -ise) forms, derived from VarCon rather than written by hand, so a pair is in the list only when the variant table says the word is American and the en-GB dictionary agrees. */

/** Where the derived list is committed. */
export const americanismsPath = 'data/prose/americanisms.txt';

/** The SCOWL size the en-GB Hunspell dictionary is built at (its readme: "The normal (non-large) dictionaries correspond to SCOWL size 60"); rarer words are left out, as the dictionary leaves them out. */
export const maxVarconLevel = 60;

/** The comment block at the top of the committed list: its source and the notice VarCon's licence asks to be kept with copies. */
export const americanismsHeader = [
  '# American spelling, then its British (en-GB, -ise) form, one pair per line, sorted.',
  '# Derived by scripts/derive-americanisms.ts from VarCon (http://wordlist.aspell.net/varcon/):',
  `# a word VarCon marks American only, at SCOWL level ${String(maxVarconLevel)} or below, that the en-GB dictionary`,
  '# rejects while it accepts the British form. Regenerate with that script; do not edit by hand.',
  '#',
  '# VarCon: Copyright 2000-2019 by Kevin Atkinson; Copyright 2016 by Benjamin Titze.',
  '# Permission to use, copy, modify, distribute and sell this array, the associated software, and its',
  '# documentation for any purpose is hereby granted without fee, provided that the above copyright notice',
  '# appears in all copies and that both that copyright notice and this permission notice appear in',
  '# supporting documentation. The authors make no representations about the suitability of this array for',
  '# any purpose. It is provided "as is" without express or implied warranty.',
  '',
].join('\n');

const levelPattern = /^# .*\(level (?<level>\d+)\)/u;
const plainWord = /^[A-Za-z]+$/u;

/**
 * The spellings in one VarCon line, each with the region tags that use it.
 * @param line - A VarCon entry line such as `A Z: organize / B: organise`.
 * @returns Each spelling with its tag tokens (`A`, `Bv`, `Z` and so on).
 */
function spellings(line: string): readonly { readonly tags: ReadonlySet<string>; readonly word: string }[] {
  const [entry] = line.split(' | ');

  return (entry ?? '').split(' / ').flatMap((part) => {
    const [tags, word] = part.split(': ');
    if (tags === undefined || word === undefined) {
      return [];
    }

    return [{ tags: new Set(tags.trim().split(' ')), word: word.trim() }];
  });
}

/**
 * Derives the American to British pairs from the text of VarCon's `varcon.txt`.
 * @param varcon - The whole file.
 * @param isBritish - Whether the en-GB dictionary accepts a word.
 * @returns `[american, british]` pairs, sorted by the American word, each American word once.
 */
export function deriveAmericanisms(varcon: string, isBritish: (word: string) => boolean): readonly (readonly [string, string])[] {
  const pairs = new Map<string, string>();
  let level = Number.POSITIVE_INFINITY;
  for (const line of varcon.split('\n')) {
    const heading = levelPattern.exec(line);
    if (heading?.groups?.level !== undefined) {
      level = Number(heading.groups.level);
      continue;
    }
    if (line.startsWith('#') || line.trim() === '' || level > maxVarconLevel) {
      continue;
    }
    const forms = spellings(line);
    const american = forms.find((form) => form.tags.has('A') && ![...form.tags].some((tag) => tag.startsWith('B')));
    const british = forms.find((form) => form.tags.has('B'));
    if (american === undefined || british === undefined || !plainWord.test(american.word) || !plainWord.test(british.word) || pairs.has(american.word)) {
      continue;
    }
    if (!isBritish(american.word) && isBritish(british.word)) {
      pairs.set(american.word, british.word);
    }
  }

  return [...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Reads the committed list.
 * @param text - The file, comment lines starting with `#`.
 * @returns The British form of each American spelling.
 * @throws Error - when a line is not two words.
 */
export function readAmericanisms(text: string): ReadonlyMap<string, string> {
  const pairs = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.startsWith('#') || line === '') {
      continue;
    }
    const [american, british, ...rest] = line.split(' ');
    if (american === undefined || british === undefined || rest.length > 0) {
      throw new Error(`${americanismsPath}: "${line}" is not an American spelling and its British form`);
    }
    pairs.set(american, british);
  }

  return pairs;
}

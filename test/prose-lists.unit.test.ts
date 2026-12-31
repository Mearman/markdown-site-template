import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { americanismsPath, deriveAmericanisms, maxVarconLevel, readAmericanisms } from '../src/lib/prose/americanisms';
import { banListPath, banListSchema } from '../src/lib/prose/ban-list';
import { allowlistPath, articleExceptionsPath, englishSpeller, listEntries, participlesPath, readArticleExceptions } from '../src/lib/prose/resources';

const speller = englishSpeller();
const read = (path: string): string => readFileSync(path, 'utf8');

function isSorted(entries: readonly string[]): boolean {
  return entries.every((entry, index) => index === 0 || (entries[index - 1] ?? '') < entry);
}

describe('the committed word lists', () => {
  it('are sorted by code point with no duplicates, so a merge cannot hide an entry', () => {
    for (const path of [allowlistPath, americanismsPath, articleExceptionsPath, participlesPath]) {
      expect(isSorted(listEntries(read(path))), path).toBe(true);
    }
  });

  it('hold one term per allowlist line, none of which the dictionary already accepts', () => {
    const entries = listEntries(read(allowlistPath));

    expect(entries.filter((entry) => entry.trim() !== entry || entry.includes(' '))).toEqual([]);
    expect(entries.filter((entry) => speller.correct(entry))).toEqual([]);
  });

  it('pair each American spelling the dictionary rejects with a British form it accepts', () => {
    const pairs = readAmericanisms(read(americanismsPath));

    expect(pairs.size).toBeGreaterThan(0);
    expect([...pairs].filter(([american, british]) => speller.correct(american) || !speller.correct(british))).toEqual([]);
  });

  it('read the article exceptions and refuse a malformed line', () => {
    expect(readArticleExceptions(read(articleExceptionsPath)).stems.get('hour')).toBe('an');
    expect(readArticleExceptions(read(articleExceptionsPath)).words.get('readme')).toBe('a');
    expect(() => readArticleExceptions('hour the\n')).toThrow(articleExceptionsPath);
  });

  it('give every ban-list entry an id, a pattern that compiles, a reason, a suggestion and a source', () => {
    const entries = banListSchema.parse(JSON.parse(read(banListPath)));

    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(() => new RegExp(entry.pattern, 'giu'), entry.id).not.toThrow();
    }
    expect(() => banListSchema.parse([...entries, entries[0]])).toThrow('every entry needs its own id');
  });
});

describe('deriveAmericanisms', () => {
  const rareLevel = maxVarconLevel + 1;
  const varcon = ['# color <verified> (level 10)', 'A: color / B: colour', '', '# license (level 10)', 'A Cv: license / AV B C: licence | <N>', '', '# organize (level 35)', 'A Z: organize / B: organise', '', `# colorimeter (level ${String(rareLevel)})`, 'A: colorimeter / B: colourimeter'].join('\n');

  it('keeps an American-only spelling the dictionary rejects, at the dictionary level or below', () => {
    expect(deriveAmericanisms(varcon, (word) => speller.correct(word))).toEqual([
      ['color', 'colour'],
      ['organize', 'organise'],
    ]);
  });
});

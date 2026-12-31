import { describe, expect, it } from 'vitest';

import { wrappedLineCount } from '../src/lib/ubuntu';

/** Every character is one unit wide, so a limit is a number of characters. */
const characters = (run: string): number => run.length;
const lineLimit = 9;
const wordTooWide = 8;
const narrowLimit = 3;
const hyphenLimit = 5;
const digitHyphenLimit = 6;

describe('wrappedLineCount', () => {
  it('keeps a line that is exactly as wide as the limit', () => {
    expect(wrappedLineCount('aaaa bbbb', lineLimit, characters)).toBe(1);
    expect(wrappedLineCount('aaaa bbbbc', lineLimit, characters)).toBe(2);
  });

  it('does not count the space that ends a line towards its width', () => {
    expect(wrappedLineCount('aaaa bbbb ', lineLimit, characters)).toBe(1);
  });

  it('breaks after a hyphen between two letters and nowhere else in a word', () => {
    expect(wrappedLineCount('abcd-efgh', hyphenLimit, characters)).toBe(2);
    expect(wrappedLineCount('abcd-1234', digitHyphenLimit, characters)).toBe(1);
  });

  it('does not break at a no-break space', () => {
    expect(wrappedLineCount('aaaa\u00a0bbbb', lineLimit - 1, characters)).toBe(1);
  });

  it('gives a word wider than the line a line of its own, and an empty text one line', () => {
    expect(wrappedLineCount(`${'a'.repeat(wordTooWide)} b`, narrowLimit, characters)).toBe(2);
    expect(wrappedLineCount('', lineLimit, characters)).toBe(1);
  });
});

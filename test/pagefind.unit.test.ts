import { describe, expect, it } from 'vitest';

import { excerptPieces } from '../src/lib/pagefind';

describe('excerptPieces', () => {
  it('flags the matched words and keeps the text between them in order', () => {
    expect(excerptPieces('an audit of <mark>TempleOS</mark> and <mark>HolyC</mark> claims')).toEqual([
      { match: false, text: 'an audit of ' },
      { match: true, text: 'TempleOS' },
      { match: false, text: ' and ' },
      { match: true, text: 'HolyC' },
      { match: false, text: ' claims' },
    ]);
  });

  it('decodes the character references Pagefind writes, so the pieces are plain text', () => {
    expect(excerptPieces('a &amp; b &lt;<mark>c</mark>&gt; &#x27;d&#39;').map((piece) => piece.text).join('')).toBe("a & b <c> 'd'");
  });

  it('returns nothing for an empty excerpt', () => {
    expect(excerptPieces('')).toEqual([]);
  });
});

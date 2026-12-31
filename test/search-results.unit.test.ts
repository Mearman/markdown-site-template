import { describe, expect, it } from 'vitest';

import type { SearchHit } from '../src/lib/pagefind';
import { preferSection, relaxedQueries } from '../src/lib/search-results';

function hit(url: string): SearchHit {
  return { excerpt: [], kind: 'post', title: url, url };
}

describe('preferSection', () => {
  const hits = [hit('/topics/a/'), hit('/posts/b/'), hit('/pages/c/'), hit('/posts/d/')];

  it('moves the section to the front, keeping the order within each group', () => {
    expect(preferSection(hits, 'posts').map((entry) => entry.url)).toEqual(['/posts/b/', '/posts/d/', '/topics/a/', '/pages/c/']);
  });

  it('keeps every result and leaves the order when there is no section or none matches', () => {
    expect(preferSection(hits, undefined)).toBe(hits);
    expect(preferSection(hits, 'repos')).toEqual(hits);
  });

  it('does not take a section for a longer name that starts the same', () => {
    expect(preferSection([hit('/postscript/x/'), hit('/posts/y/')], 'posts').map((entry) => entry.url)).toEqual(['/posts/y/', '/postscript/x/']);
  });
});

describe('relaxedQueries', () => {
  it('lists the whole query and then each shorter prefix', () => {
    expect(relaxedQueries('agent file cannot')).toEqual(['agent file cannot', 'agent file', 'agent']);
  });

  it('treats any run of whitespace as one separator and has nothing for no words', () => {
    expect(relaxedQueries('  a   b ')).toEqual(['a b', 'a']);
    expect(relaxedQueries('   ')).toEqual([]);
  });
});

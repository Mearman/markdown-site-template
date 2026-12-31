import { describe, expect, it } from 'vitest';

import { editDistance, maxTypoDistance, nearestSlug } from '../src/lib/nearest';

const three = 3;
const four = 4;
const ten = 10;

describe('editDistance', () => {
  it('counts single-character insertions, deletions and substitutions', () => {
    expect(editDistance('hello-world', 'hello-wrld')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(three);
    expect(editDistance('same', 'same')).toBe(0);
    expect(editDistance('', 'abc')).toBe(three);
  });
});

describe('maxTypoDistance', () => {
  it('grows with the target length, so a short name tolerates no edit', () => {
    expect(maxTypoDistance(three)).toBe(0);
    expect(maxTypoDistance(ten)).toBeGreaterThan(maxTypoDistance(four));
  });
});

describe('nearestSlug', () => {
  it('returns the closest candidate within the threshold, the alphabetically first on a tie', () => {
    expect(nearestSlug('hello-wrld', ['zebra', 'hello-world', 'hello-worlds'])).toBe('hello-world');
    expect(nearestSlug('abcdefgh', ['abcdefgx', 'abcdefgy'])).toBe('abcdefgx');
  });

  it('returns nothing for a name that merely is not written yet', () => {
    expect(nearestSlug('future-chapter', ['hello-world', 'about'])).toBeUndefined();
  });

  it('never suggests the name itself', () => {
    expect(nearestSlug('hello-world', ['hello-world'])).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';

import { ancestorsOf, buildTree, isValidPath, parentOf, withAncestors } from '../src/lib/hierarchy';

describe('hierarchy', () => {
  it('validates every segment', () => {
    expect(isValidPath('ai/ml/transformers')).toBe(true);
    expect(isValidPath('ai')).toBe(true);
    for (const bad of ['', '/ai', 'ai/', 'ai//ml', 'Ai/ml', 'ai/ml_x', 'ai/-ml']) {
      expect(isValidPath(bad)).toBe(false);
    }
  });

  it('derives parent and ancestors from the path alone', () => {
    expect(parentOf('a/b/c')).toBe('a/b');
    expect(parentOf('a')).toBeUndefined();
    expect(ancestorsOf('a/b/c')).toEqual(['a', 'a/b']);
    expect(withAncestors('a/b')).toEqual(['a', 'a/b']);
  });

  it('builds a tree with implicit ancestors and lets a definition take over', () => {
    const tree = buildTree(['ai/ml/transformers', 'maths']);
    expect(tree).toEqual([
      { children: [{ children: [{ children: [], implicit: false, path: 'ai/ml/transformers' }], implicit: true, path: 'ai/ml' }], implicit: true, path: 'ai' },
      { children: [], implicit: false, path: 'maths' },
    ]);
    const defined = buildTree(['ai/ml/transformers', 'ai/ml']);
    expect(defined[0]?.children[0]?.implicit).toBe(false);
  });
});

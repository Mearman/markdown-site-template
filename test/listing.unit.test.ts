import { describe, expect, it } from 'vitest';

import { collectByPath } from '../src/lib/listing';
import { buildModel } from '../src/lib/model';

const files = {
  'posts/2024-05-01-a.md': '---\ntitle: A\npublished: true\ntags: [ai/ml/transformers, x/y]\n---\nA\n',
  'posts/2024-05-02-b.md': '---\ntitle: B\npublished: true\ntags: [ai/vision]\n---\nB\n',
  'posts/2024-05-03-c.md': '---\ntitle: C\npublished: true\ntags: [maths]\n---\nC\n',
};

describe('collectByPath', () => {
  const docs = buildModel({ files: new Map(Object.entries(files)), repos: [] }).docs;
  const titles = (map: ReadonlyMap<string, readonly { readonly title: string }[]>, path: string): string[] => (map.get(path) ?? []).map((d) => d.title);

  it('lists a document under its path and every ancestor', () => {
    const tags = collectByPath(docs, (d) => d.data.tags);
    expect(titles(tags, 'ai/ml/transformers')).toEqual(['A']);
    expect(titles(tags, 'ai/ml')).toEqual(['A']);
    expect(titles(tags, 'ai')).toEqual(['A', 'B']);
    expect(titles(tags, 'maths')).toEqual(['C']);
    expect(titles(tags, 'x')).toEqual(['A']);
    expect(titles(tags, 'x/y')).toEqual(['A']);
    expect([...tags.keys()].sort()).toEqual(['ai', 'ai/ml', 'ai/ml/transformers', 'ai/vision', 'maths', 'x', 'x/y']);
  });
});

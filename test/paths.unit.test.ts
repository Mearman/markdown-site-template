import { describe, expect, it } from 'vitest';

import { filenameDate, locate } from '../src/lib/paths';

describe('locate', () => {
  it.each([
    ['posts/2024-05-01-hello-world.md', 'post', 'hello-world', '/posts/hello-world/'],
    ['topics/app-development.md', 'topic', 'app-development', '/topics/app-development/'],
    ['topics/ai/ml.md', 'topic', 'ai/ml', '/topics/ai/ml/'],
    ['repos/example-org/pgkg.md', 'repo', 'example-org/pgkg', '/repos/example-org/pgkg/'],
    ['pages/notes/zod.md', 'page', 'notes/zod', '/pages/notes/zod/'],
  ])('%s', (path, kind, slug, url) => {
    expect(locate(path)).toEqual({ kind, slug, url });
  });

  it.each(['README.md', 'posts/README.md', 'posts/hello.md', 'posts/2024-5-1-x.md', 'topics/Bad_Slug.md', 'pages/README.md', 'other/x.md', 'pages/x.txt', 'about.md'])(
    'ignores %s',
    (path) => {
      expect(locate(path)).toBeUndefined();
    },
  );
});

describe('filenameDate', () => {
  it('reads the date prefix of a post', () => {
    expect(filenameDate('posts/2024-05-01-hello.md')).toBe('2024-05-01');
    expect(filenameDate('pages/x.md')).toBeUndefined();
  });
});

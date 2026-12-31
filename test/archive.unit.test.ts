import { describe, expect, it } from 'vitest';

import { buildArchive, periodUrl } from '../src/lib/archive';
import { buildModel } from '../src/lib/model';

function posts(...names: readonly string[]) {
  const files = new Map(names.map((name) => [`posts/${name}.md`, `---\ntitle: ${name}\npublished: true\n---\n${name}\n`]));

  return buildModel({ files, repos: [] }).docs.filter((doc) => doc.kind === 'post');
}

const archive = buildArchive(posts('2024-12-30-a', '2025-01-02-b', '2025-01-20-c', '2025-03-05-d', '2025-03-05-e'));
const get = (url: string) => {
  const period = archive.get(url);
  if (period === undefined) {
    throw new Error(`no period ${url}`);
  }

  return period;
};

describe('periodUrl', () => {
  it('nests a year, month and day under /posts/', () => {
    expect([periodUrl('2025'), periodUrl('2025-03'), periodUrl('2025-03-05')]).toEqual(['/posts/2025/', '/posts/2025/03/', '/posts/2025/03/05/']);
  });
});

describe('buildArchive', () => {
  it('has a period only where there are posts', () => {
    expect([...archive.keys()].filter((url) => url.startsWith('/posts/2025/')).sort()).toEqual([
      '/posts/2025/', '/posts/2025/01/', '/posts/2025/01/02/', '/posts/2025/01/20/', '/posts/2025/03/', '/posts/2025/03/05/',
    ]);
    expect(archive.has('/posts/2025/02/')).toBe(false);
  });

  it('lists every post of a period and below it, newest first', () => {
    expect(get('/posts/2025/').posts.map((p) => p.title)).toEqual(['2025-03-05-d', '2025-03-05-e', '2025-01-20-c', '2025-01-02-b']);
    expect(get('/posts/2025/03/05/').posts).toHaveLength(2);
  });

  it('lists only the contentful children, oldest first, and a day has none', () => {
    expect(get('/posts/2025/').children).toEqual(['/posts/2025/01/', '/posts/2025/03/']);
    expect(get('/posts/2025/01/').children).toEqual(['/posts/2025/01/02/', '/posts/2025/01/20/']);
    expect(get('/posts/2025/01/02/').children).toEqual([]);
  });

  it('links each period to its parent, and a year has none', () => {
    expect(get('/posts/2025/').parent).toBeUndefined();
    expect(get('/posts/2025/03/').parent).toBe('/posts/2025/');
    expect(get('/posts/2025/03/05/').parent).toBe('/posts/2025/03/');
  });

  it('links to the previous and next period of the same size, skipping empty ones and crossing parents', () => {
    expect(get('/posts/2025/01/').previous).toBe('/posts/2024/12/');
    expect(get('/posts/2025/01/').next).toBe('/posts/2025/03/');
    expect(get('/posts/2025/01/02/').previous).toBe('/posts/2024/12/30/');
    expect(get('/posts/2025/01/20/').next).toBe('/posts/2025/03/05/');
    expect(get('/posts/2024/').previous).toBeUndefined();
    expect(get('/posts/2025/').next).toBeUndefined();
  });

  it('labels each period in words', () => {
    expect([get('/posts/2025/').label, get('/posts/2025/03/').label, get('/posts/2025/03/05/').label]).toEqual(['2025', 'March 2025', '5 March 2025']);
  });

  it('refuses a post whose path is a period page', () => {
    const [post] = posts('2025-03-05-x');
    if (post === undefined) {
      throw new Error('no post');
    }

    expect(() => buildArchive([post, { ...post, date: '2025-03-05', url: '/posts/2025/' }])).toThrow(/collides/);
  });
});

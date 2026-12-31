import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { buildModel } from '../src/lib/model';
import type { Model } from '../src/lib/model';
import { ContentError } from '../src/lib/problems';
import type { Problem } from '../src/lib/problems';
import { resolveLocation } from '../src/lib/paths';

function model(files: Readonly<Record<string, string>>): Model {
  return buildModel({ files: new Map(Object.entries(files)), repos: [] });
}

function problemsOf(files: Readonly<Record<string, string>>): readonly Problem[] {
  try {
    model(files);
  } catch (error) {
    if (error instanceof ContentError) {
      return error.problems;
    }
    throw error;
  }

  return [];
}

const doc = (front: string, body = 'Body.'): string => `---\ntitle: T\npublished: true\n${front}---\n${body}\n`;

describe('resolveLocation', () => {
  it('keeps the filename slug when there is no override', () => {
    expect(resolveLocation('posts/2024-05-01-hello-world.md', undefined)).toEqual({ fileSlug: 'hello-world', fileUrl: '/posts/hello-world/', kind: 'post', slug: 'hello-world', url: '/posts/hello-world/' });
  });

  it('takes a post URL slug from the override and keeps the filename slug apart', () => {
    expect(resolveLocation('posts/2024-05-01-hello-world.md', 'greetings')).toEqual({ fileSlug: 'hello-world', fileUrl: '/posts/hello-world/', kind: 'post', slug: 'greetings', url: '/posts/greetings/' });
  });

  it('replaces only the last segment of a nested page, so the page keeps its place in the tree', () => {
    expect(resolveLocation('pages/notes/zod-schemas.md', 'zod')).toEqual({ fileSlug: 'notes/zod-schemas', fileUrl: '/pages/notes/zod-schemas/', kind: 'page', slug: 'notes/zod', url: '/pages/notes/zod/' });
  });

  it('is undefined for a path that is not content', () => {
    expect(resolveLocation('posts/README.md', 'x')).toBeUndefined();
  });
});

describe('the slug and redirectFrom front matter', () => {
  it('serves a post at its override and redirects its filename URL and every former slug to it', () => {
    const built = model({ 'posts/2024-05-01-hello-world.md': doc('slug: greetings\nredirectFrom: [salutations, hi]\n') });

    expect(built.docs[0]).toMatchObject({ fileSlug: 'hello-world', slug: 'greetings', url: '/posts/greetings/' });
    expect(built.docs[0]?.redirects).toEqual(['/posts/hello-world/', '/posts/salutations/', '/posts/hi/']);
  });

  it('gives a document without either field no redirects', () => {
    expect(model({ 'posts/2024-05-01-hello.md': doc('') }).docs[0]?.redirects).toEqual([]);
  });

  it('redirects former slugs of a file that has no override, since a renamed file changes its URL', () => {
    expect(model({ 'posts/2024-05-01-hello.md': doc('redirectFrom: [hello-world]\n') }).docs[0]?.redirects).toEqual(['/posts/hello-world/']);
  });

  it.each([
    ['upper case', 'Greetings'],
    ['an underscore', 'hello_world'],
    ['a leading hyphen', '-hello'],
    ['a trailing hyphen', 'hello-'],
    ['a doubled hyphen', 'hello--world'],
    ['a slash', 'a/b'],
    ['non-ASCII', 'café'],
    ['an empty string', "''"],
  ])('rejects a slug with %s, naming the file', (_label, value) => {
    const problems = problemsOf({ 'posts/2024-05-01-hello.md': doc(`slug: ${value}\n`) });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ file: 'posts/2024-05-01-hello.md', kind: 'front-matter' });
    expect(problems[0]?.message).toMatch(/^slug: /u);
  });

  it('rejects a bad former slug the same way', () => {
    expect(problemsOf({ 'posts/2024-05-01-hello.md': doc('redirectFrom: [Old]\n') })[0]).toMatchObject({ file: 'posts/2024-05-01-hello.md', kind: 'front-matter' });
  });

  it.each([
    ['topics/ai.md', 'a topic, whose slug is its tag path'],
    ['repos/example-org/pgkg.md', 'a repository note, whose slug is the repository name'],
  ])('refuses an override on %s (%s)', (path) => {
    const problems = problemsOf({ [path]: doc('slug: other\n') });

    expect(problems).toEqual([expect.objectContaining({ file: path, kind: 'slug-not-allowed' })]);
  });

  it('refuses an override that repeats the filename slug, since it changes nothing', () => {
    expect(problemsOf({ 'posts/2024-05-01-hello.md': doc('slug: hello\n') })).toEqual([expect.objectContaining({ file: 'posts/2024-05-01-hello.md', kind: 'redundant-slug' })]);
  });

  it('refuses a former slug that is the current slug', () => {
    expect(problemsOf({ 'posts/2024-05-01-hello.md': doc('slug: greetings\nredirectFrom: [greetings]\n') })).toEqual([expect.objectContaining({ kind: 'redundant-slug' })]);
  });

  it('refuses two documents at one URL, naming both files', () => {
    const problems = problemsOf({ 'posts/2024-05-01-a.md': doc('slug: same\n'), 'posts/2024-05-02-b.md': doc('slug: same\n') });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'url-collision' });
    expect(problems[0]?.message).toContain('posts/2024-05-01-a.md');
    expect(problems[0]?.message).toContain('posts/2024-05-02-b.md');
  });

  it('refuses an override that takes the filename URL of another file', () => {
    expect(problemsOf({ 'posts/2024-05-01-a.md': doc('slug: b\n'), 'posts/2024-05-02-b.md': doc('') }).map((p) => p.kind)).toEqual(['url-collision']);
  });

  it('refuses a redirect from a URL another document is served at', () => {
    expect(problemsOf({ 'posts/2024-05-01-a.md': doc('redirectFrom: [b]\n'), 'posts/2024-05-02-b.md': doc('') }).map((p) => p.kind)).toEqual(['url-collision']);
  });

  it('allows the same slug in two kinds, since posts and pages live under different paths', () => {
    expect(problemsOf({ 'pages/same.md': doc(''), 'posts/2024-05-01-a.md': doc('slug: same\n') })).toEqual([]);
  });

  it('refuses a post slug that is a year, since /posts/<year>/ is the archive page for that year', () => {
    expect(problemsOf({ 'posts/2024-05-01-a.md': doc('slug: "2024"\n') }).map((p) => p.kind)).toEqual(['reserved-url']);
    expect(problemsOf({ 'posts/2024-05-01-2023.md': doc('') }).map((p) => p.kind)).toEqual(['reserved-url']);
  });

  it('refuses a redirect from a year, which would replace that year\'s archive page', () => {
    expect(problemsOf({ 'posts/2024-05-01-a.md': doc('redirectFrom: ["2024"]\n') }).map((p) => p.kind)).toEqual(['reserved-url']);
    expect(problemsOf({ 'posts/2024-05-01-2023.md': doc('slug: renamed\n') }).map((p) => p.kind)).toEqual(['reserved-url']);
  });
});

describe('links and ghosts around an override', () => {
  const run = (files: Readonly<Record<string, string>>, extra: readonly string[] = []): ReturnType<typeof analyse> => analyse(model(files), new Set([...Object.keys(files), ...extra]));

  it('resolves a relative .md link to the overridden document', () => {
    const result = run({ 'posts/2024-05-01-a.md': doc('slug: renamed\n'), 'posts/2024-05-02-b.md': doc('', '[a](2024-05-01-a.md)') });

    expect(result.problems).toEqual([]);
    expect(result.edges).toContainEqual({ from: 'post:b', kind: 'link', to: 'post:renamed' });
  });

  it('fails a site-path link to a redirect, naming the URL to use instead', () => {
    const result = run({ 'posts/2024-05-01-a.md': doc('slug: renamed\n'), 'posts/2024-05-02-b.md': doc('', '[a](/posts/a/)') });

    expect(result.problems).toEqual([expect.objectContaining({ file: 'posts/2024-05-02-b.md', kind: 'link-to-redirect' })]);
    expect(result.problems[0]?.message).toContain('/posts/renamed/');
  });

  it('fails a missing link target whose ghost would take the URL of an overridden document', () => {
    const result = run({ 'posts/2024-05-01-a.md': doc('slug: taken\n'), 'posts/2024-05-02-b.md': doc('', '[t](2024-04-01-taken.md)') });

    expect(result.problems.map((p) => p.kind)).toEqual(['ghost-collision']);
  });

  it('fails a missing link target whose placeholder would take an archive year page', () => {
    const result = run({ 'posts/2024-05-02-b.md': doc('', '[t](2024-04-01-2023.md)') });

    expect(result.problems.map((p) => p.kind)).toEqual(['reserved-url']);
  });

  it('fails a missing link target whose ghost would take a redirect URL', () => {
    const result = run({ 'posts/2024-05-01-a.md': doc('slug: renamed\n'), 'posts/2024-05-02-b.md': doc('', '[t](2024-04-01-a.md)') });

    expect(result.problems.map((p) => p.kind)).toEqual(['ghost-collision']);
  });

  it('matches a near-miss link against filenames, since the link names a file', () => {
    const result = run({ 'posts/2024-05-01-hello-world.md': doc('slug: greetings\n'), 'posts/2024-05-02-b.md': doc('', '[t](2024-05-01-hello-wrld.md)') });

    expect(result.hints.map((hint) => hint.message)).toEqual(['posts/2024-05-01-hello-wrld.md is not written; did you mean posts/2024-05-01-hello-world.md?']);
    expect(result.ghosts[0]?.nearest).toMatchObject({ url: '/posts/greetings/' });
  });
});

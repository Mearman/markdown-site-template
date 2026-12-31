import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { buildModel } from '../src/lib/model';
import type { Model } from '../src/lib/model';
import { ContentError } from '../src/lib/problems';
import type { Problem } from '../src/lib/problems';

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

function kindsOf(files: Readonly<Record<string, string>>): readonly string[] {
  return problemsOf(files).map((problem) => problem.kind);
}

const doc = (front: string, body = 'Body.'): string => `---\ntitle: Testing the tests\npublished: true\n${front}---\n${body}\n`;
const post = 'posts/2024-05-01-hello.md';

describe('the aliases front matter', () => {
  it('redirects each alias from its kebab form, beside the page, and keeps both forms on the document', () => {
    const built = model({ [post]: doc('aliases: [Mutation Testing, single-source-of-truth]\n') });

    expect(built.docs[0]?.redirects).toEqual(['/posts/mutation-testing/', '/posts/single-source-of-truth/']);
    expect(built.docs[0]?.aliases).toEqual([
      { slug: 'mutation-testing', title: 'Mutation Testing' },
      { slug: 'single-source-of-truth', title: 'Single Source of Truth' },
    ]);
  });

  it('keeps a nested page\'s alias in the page\'s own folder', () => {
    expect(model({ 'pages/notes/zod.md': doc('aliases: [Zod Schemas]\n') }).docs[0]?.redirects).toEqual(['/pages/notes/zod-schemas/']);
  });

  it('places alias redirects after the filename and redirectFrom ones', () => {
    expect(model({ [post]: doc('slug: greetings\nredirectFrom: [hi]\naliases: [Salutations]\n') }).docs[0]?.redirects).toEqual(['/posts/hello/', '/posts/hi/', '/posts/salutations/']);
  });

  it('gives a document without aliases none', () => {
    expect(model({ [post]: doc('') }).docs[0]?.aliases).toEqual([]);
  });

  it.each([
    ['a string', 'aliases: Mutation Testing\n'],
    ['a number in the list', 'aliases: [Mutation Testing, 3]\n'],
    ['a map', 'aliases: { name: Mutation Testing }\n'],
  ])('rejects %s, naming the field', (_label, front) => {
    const problems = problemsOf({ [post]: doc(front) });

    expect(problems.map((problem) => problem.kind)).toEqual(['front-matter']);
    expect(problems[0]?.message).toMatch(/^aliases/u);
  });

  it('rejects an alias with no letters or digits, which would have an empty slug', () => {
    expect(kindsOf({ [post]: doc('aliases: ["!?"]\n') })).toEqual(['alias-empty']);
    expect(kindsOf({ [post]: doc('aliases: [Mutation Testing]\n') })).toEqual([]);
  });

  it('rejects an alias holding a letter with no ASCII form, naming it', () => {
    const problems = problemsOf({ [post]: doc('aliases: [Straße]\n') });

    expect(problems.map((problem) => problem.kind)).toEqual(['alias-not-ascii']);
    expect(problems[0]?.message).toContain('ß');
    expect(kindsOf({ [post]: doc('aliases: [Café Culture]\n') })).toEqual([]);
  });

  it('rejects an alias that is a path, since an alias names one URL segment', () => {
    expect(kindsOf({ [post]: doc('aliases: [notes/mutation-testing]\n') })).toEqual(['alias-path']);
    expect(kindsOf({ [post]: doc('aliases: ["notes\\\\mutation"]\n') })).toEqual(['alias-path']);
  });

  it('rejects two aliases on one page that come to the same slug', () => {
    expect(kindsOf({ [post]: doc('aliases: [Mutation Testing, mutation-testing]\n') })).toEqual(['alias-repeated']);
    expect(kindsOf({ [post]: doc('aliases: [Mutation Testing, Mutation Analysis]\n') })).toEqual([]);
  });

  it('rejects an alias that repeats a redirect the page already has', () => {
    expect(kindsOf({ [post]: doc('redirectFrom: [mutation-testing]\naliases: [Mutation Testing]\n') })).toEqual(['alias-repeated']);
    expect(kindsOf({ [post]: doc('slug: greetings\naliases: [Hello]\n') })).toEqual(['alias-repeated']);
  });

  it('rejects an alias that is the page\'s own slug or its title', () => {
    expect(kindsOf({ [post]: doc('aliases: [Hello]\n') })).toEqual(['alias-redundant']);
    expect(kindsOf({ [post]: doc('aliases: [Testing the Tests]\n') })).toEqual(['alias-redundant']);
    expect(kindsOf({ [post]: doc('aliases: [Testing Tests]\n') })).toEqual([]);
  });

  it('rejects the same alias on two pages, naming both', () => {
    const problems = problemsOf({ [post]: doc('aliases: [Mutation Testing]\n'), 'posts/2024-05-02-other.md': doc('aliases: [mutation-testing]\n') });

    expect(problems.map((problem) => problem.kind)).toEqual(['url-collision']);
    expect(problems[0]?.message).toContain('posts/2024-05-02-other.md');
    expect(kindsOf({ [post]: doc('aliases: [Mutation Testing]\n'), 'pages/other.md': doc('aliases: [mutation-testing]\n') })).toEqual([]);
  });

  it('rejects an alias at the URL of another page or of another page\'s redirect', () => {
    expect(kindsOf({ [post]: doc('aliases: [Other]\n'), 'posts/2024-05-02-other.md': doc('') })).toEqual(['url-collision']);
    expect(kindsOf({ [post]: doc('aliases: [Former]\n'), 'posts/2024-05-02-other.md': doc('redirectFrom: [former]\n') })).toEqual(['url-collision']);
  });

  it('rejects an alias at an archive year page', () => {
    expect(kindsOf({ [post]: doc('aliases: ["2024"]\n') })).toEqual(['reserved-url']);
  });

  it.each([
    ['topics/ai.md', 'a topic, whose slug is its tag path'],
    ['repos/example-org/pgkg.md', 'a repository note, whose slug is the repository name'],
  ])('refuses aliases on %s (%s)', (path) => {
    expect(problemsOf({ [path]: doc('aliases: [Other Name]\n') })).toEqual([expect.objectContaining({ file: path, kind: 'slug-not-allowed' })]);
  });

  it('checks a draft\'s aliases the same way, so publishing it cannot break the build', () => {
    expect(kindsOf({ [post]: '---\ntitle: Draft\naliases: [Other]\n---\nBody.\n', 'posts/2024-05-02-other.md': doc('') })).toEqual(['url-collision']);
  });
});

describe('links to an alias URL', () => {
  it('fail like a link to any redirect, naming the URL to use instead', () => {
    const files = { [post]: doc('aliases: [Mutation Testing]\n'), 'posts/2024-05-02-b.md': doc('', '[m](/posts/mutation-testing/)') };
    const result = analyse(model(files), new Set(Object.keys(files)));

    expect(result.problems).toEqual([expect.objectContaining({ file: 'posts/2024-05-02-b.md', kind: 'link-to-redirect' })]);
    expect(result.problems[0]?.message).toContain('/posts/hello/');
  });
});

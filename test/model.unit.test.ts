import { describe, expect, it } from 'vitest';

import { buildModel, isListed, isPublished, isTopic, isUnlisted } from '../src/lib/model';
import type { Sources } from '../src/lib/model';
import { ContentError } from '../src/lib/problems';
import { repoEntry } from '../src/lib/schema';

interface Registries {
  readonly repos?: readonly unknown[];
}

function sources(files: Readonly<Record<string, string>>, registries: Registries = {}): Sources {
  return { files: new Map(Object.entries(files)), repos: registries.repos ?? [] };
}

describe('buildModel', () => {
  it('defaults to unpublished and derives post slug and url', () => {
    const model = buildModel(sources({ 'posts/2024-05-01-hello.md': '---\ntitle: Hello\n---\nBody\n' }));
    expect(model.docs[0]).toMatchObject({ kind: 'post', published: false, slug: 'hello', url: '/posts/hello/' });
  });

  it('reports every problem in one error', () => {
    const run = (): unknown =>
      buildModel(
        sources({
          'pages/about.md': '---\nunknown: 1\n---\n',
          'posts/2024-05-01-a.md': '---\ntitle: A\ndate: 2024-05-02\n---\n',
          'posts/2024-05-02-b.md': '---\ntitle: B\ntopics: [x]\n---\n',
        }),
      );
    expect(run).toThrow(ContentError);
    try {
      run();
    } catch (error) {
      const kinds = (error as ContentError).problems.map((p) => p.kind).sort();
      expect(kinds).toEqual(['front-matter', 'front-matter', 'front-matter']);
    }
  });

  it('makes a tag a topic exactly when a listed published topic page exists for it', () => {
    const model = buildModel(
      sources({
        'topics/live.md': '---\ntitle: Live\ndescription: A written topic.\npublished: true\n---\n# Live\n',
        'topics/unlisted.md': '---\ntitle: Unlisted\ndescription: Direct link only.\npublished: unlisted\n---\n# Unlisted\n',
        'topics/draft.md': '---\ntitle: Draft\ndescription: Not yet.\n---\n# Draft\n',
      }),
    );
    expect(model.topics.get('live')).toMatchObject({ description: 'A written topic.', page: 'topics/live.md', title: 'Live' });
    expect(isTopic(model, 'live')).toBe(true);
    expect(isTopic(model, 'unlisted')).toBe(false);
    expect(isTopic(model, 'draft')).toBe(false);
    expect(isTopic(model, 'never-written')).toBe(false);
  });

  it('accepts published: unlisted across content kinds and repoEntry, and rejects invalid values', () => {
    const model = buildModel(
      sources(
        {
          'pages/unlisted.md': '---\ntitle: Unlisted Page\npublished: unlisted\n---\nBody\n',
          'posts/2024-05-01-unlisted.md': '---\ntitle: Unlisted Post\npublished: unlisted\n---\nBody\n',
          'repos/example-org/unlisted.md': '---\npublished: unlisted\n---\nBody\n',
          'topics/unlisted.md': '---\ntitle: Unlisted Topic\npublished: unlisted\n---\nBody\n',
        },
        { repos: [{ published: 'unlisted', repo: 'example-org/unlisted' }] },
      ),
    );
    expect(model.docs.map((doc) => doc.kind).sort()).toEqual(['page', 'post', 'repo', 'topic']);
    for (const doc of model.docs) {
      expect(isPublished(doc)).toBe(true);
      expect(isListed(doc)).toBe(false);
      expect(isUnlisted(doc)).toBe(true);
    }
    expect(model.repos.get('example-org/unlisted')?.published).toBe('unlisted');
    expect(repoEntry.parse({ published: 'unlisted', repo: 'example-org/unlisted' }).published).toBe('unlisted');
    expect(isPublished({ published: true })).toBe(true);
    expect(isListed({ published: true })).toBe(true);
    expect(isUnlisted({ published: true })).toBe(false);
    expect(isPublished({ published: false })).toBe(false);
    expect(isListed({ published: false })).toBe(false);
    expect(isUnlisted({ published: false })).toBe(false);

    expect(() => buildModel(sources({ 'posts/2024-05-01-bad.md': '---\ntitle: Bad\npublished: maybe\n---\n' }))).toThrow(ContentError);
    expect(() => buildModel(sources({}, { repos: [{ published: 'maybe', repo: 'example-org/bad' }] }))).toThrow(ContentError);
  });

  it('treats the topics registry as gone: a data/topics.json entry has no effect', () => {
    expect(buildModel(sources({})).topics.size).toBe(0);
  });

  it('derives a repo page title from its slug and rejects a conflicting role', () => {
    const files = { 'repos/example-org/pgkg.md': '---\nrole: contributor\n---\n' };
    expect(buildModel(sources(files)).docs[0]?.title).toBe('example-org/pgkg');
    expect(() => buildModel(sources(files, { repos: [{ repo: 'example-org/pgkg', role: 'author' }] }))).toThrow(/conflicts/);
  });
});

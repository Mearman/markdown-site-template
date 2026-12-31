import { describe, expect, it } from 'vitest';

import { buildBibliography } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import {
  checkGistVisibility,
  checkRepoVisibility,
  publishedGistReferences,
  publishedRepoReferences,
  refreshGistVisibility,
  refreshVisibility,
  visibilitySchema,
} from '../src/lib/visibility';
import type { RepoVisibility } from '../src/lib/visibility';
import type { Publication } from '../src/lib/schema';

const doc = (front: string, body: string, published: Publication = true): string => `---\ntitle: T\npublished: ${String(published)}\n${front}---\n${body}\n`;
const modelOf = (files: Readonly<Record<string, string>>) => buildModel({ files: new Map(Object.entries(files)), repos: [] });
const cache = (entries: Readonly<Record<string, RepoVisibility>>): ReadonlyMap<string, RepoVisibility> => new Map(Object.entries(entries));

const publicGistId = 'aaaaaaaaaaaaaaaaaaaa';
const secretGistId = 'bbbbbbbbbbbbbbbbbbbb';
const unlistedGistId = 'cccccccccccccccccccc';
const draftGistId = 'dddddddddddddddddddd';

describe('publishedRepoReferences', () => {
  it('finds a repository in front matter, a repo note and a github.com link, ignoring case, .git and unpublished documents', () => {
    const model = modelOf({
      'posts/2024-05-01-a.md': doc('repos:\n  - Example-Owner/front\n', 'See <https://github.com/Example-Owner/Linked.git> and [x](https://github.com/example-owner/linked/issues/3).'),
      'posts/2024-05-02-b.md': doc('', 'Draft: https://github.com/example-owner/draft-only', false),
      'repos/example-owner/noted.md': doc('', 'A note.'),
      'posts/2024-05-03-c.md': doc('', 'https://github.com/orgs/example-owner/people and https://github.com/features/actions'),
    });

    expect([...publishedRepoReferences(model).keys()].sort()).toEqual(['example-owner/front', 'example-owner/linked', 'example-owner/noted']);
  });

  it('names every file that references a repository', () => {
    const model = modelOf({ 'posts/2024-05-01-a.md': doc('', 'https://github.com/o/r'), 'pages/p.md': doc('repos:\n  - o/r\n', 'x') });

    expect(publishedRepoReferences(model).get('o/r')).toEqual(['pages/p.md', 'posts/2024-05-01-a.md']);
  });
});

describe('publishedGistReferences', () => {
  it('collects gist links from listed and unlisted documents, ignoring case and drafts, without treating gists or docs as repos', () => {
    const model = modelOf({
      'posts/2024-05-01-a.md': doc('', `See https://gist.github.com/octocat/${publicGistId.toUpperCase()}, https://gist.githubusercontent.com/octocat/${secretGistId}/raw/file.txt, https://gist.github.com/${secretGistId} and https://docs.github.com/en/pages`),
      'posts/2024-05-02-u.md': doc('', `https://gist.github.com/octocat/${unlistedGistId}`, 'unlisted'),
      'posts/2024-05-03-d.md': doc('', `https://gist.github.com/octocat/${draftGistId}`, false),
    });

    expect([...publishedRepoReferences(model).keys()]).toEqual([]);
    expect([...publishedGistReferences(model).keys()].sort()).toEqual([publicGistId, secretGistId, unlistedGistId]);
  });
});

describe('checkRepoVisibility', () => {
  const model = modelOf({ 'posts/2024-05-01-a.md': doc('repos:\n  - example-owner/example-private-repo\n', 'Also https://github.com/example-owner/example-public-repo.') });

  it('fails a private repository, naming the file and the repository', () => {
    const problems = checkRepoVisibility(model, cache({ 'example-owner/example-private-repo': 'private', 'example-owner/example-public-repo': 'public' }));

    expect(problems).toEqual([{ file: 'posts/2024-05-01-a.md', kind: 'private-repo', message: 'example-owner/example-private-repo is a private repository' }]);
  });

  it('fails a repository GitHub cannot find, since a 404 may be a private repository', () => {
    const problems = checkRepoVisibility(model, cache({ 'example-owner/example-private-repo': 'public', 'example-owner/example-public-repo': 'not-found' }));

    expect(problems.map((p) => p.kind)).toEqual(['private-repo']);
    expect(problems[0]?.message).toContain('example-owner/example-public-repo');
  });

  it('fails a repository the cache has no answer for, so the cache cannot silently go stale', () => {
    const problems = checkRepoVisibility(model, cache({}));

    expect(problems.map((p) => p.kind)).toEqual(['visibility-unknown', 'visibility-unknown']);
  });

  it('passes when every referenced repository is public, and ignores a private one only a draft names', () => {
    const withDraft = modelOf({ 'posts/2024-05-01-a.md': doc('', 'https://github.com/o/public'), 'posts/2024-05-02-b.md': doc('', 'https://github.com/o/secret', false) });

    expect(checkRepoVisibility(withDraft, cache({ 'o/public': 'public', 'o/secret': 'private' }))).toEqual([]);
  });

  it('includes unlisted documents when collecting repository references and checking visibility', () => {
    const withUnlisted = modelOf({
      'posts/2024-05-01-a.md': doc('', 'https://github.com/o/public'),
      'posts/2024-05-02-u.md': doc('repos:\n  - o/unlisted-front\n', 'https://github.com/o/secret', 'unlisted'),
    });

    expect([...publishedRepoReferences(withUnlisted).keys()].sort()).toEqual(['o/public', 'o/secret', 'o/unlisted-front']);
    expect(checkRepoVisibility(withUnlisted, cache({ 'o/public': 'public', 'o/secret': 'private', 'o/unlisted-front': 'public' })).map((problem) => problem.kind)).toEqual(['private-repo']);
    expect(checkRepoVisibility(withUnlisted, cache({ 'o/public': 'public', 'o/secret': 'public', 'o/unlisted-front': 'public' }))).toEqual([]);
  });
});

describe('checkGistVisibility', () => {
  it('passes public gists and fails secret, not-found, and unknown gists on published or unlisted posts while ignoring drafts', () => {
    const model = modelOf({
      'posts/2024-05-01-a.md': doc('', `https://gist.github.com/octocat/${publicGistId}`),
      'posts/2024-05-02-u.md': doc('', `https://gist.github.com/octocat/${secretGistId}`, 'unlisted'),
      'posts/2024-05-03-d.md': doc('', `https://gist.github.com/octocat/${draftGistId}`, false),
    });

    expect(checkGistVisibility(model, cache({ [publicGistId]: 'public', [secretGistId]: 'private' })).map((p) => p.kind)).toEqual(['private-gist']);
    expect(checkGistVisibility(model, cache({ [publicGistId]: 'public', [secretGistId]: 'not-found' })).map((p) => p.kind)).toEqual(['private-gist']);
    expect(checkGistVisibility(model, cache({ [publicGistId]: 'public' })).map((p) => p.kind)).toEqual(['visibility-unknown']);
    expect(checkGistVisibility(model, cache({ [publicGistId]: 'public', [secretGistId]: 'public' }))).toEqual([]);
  });
});

describe('refreshVisibility and refreshGistVisibility', () => {
  it('asks the lookup once per referenced repository and keeps nothing for repositories no longer referenced', async () => {
    const model = modelOf({ 'posts/2024-05-01-a.md': doc('', 'https://github.com/o/a https://github.com/o/b') });
    const asked: string[] = [];
    const result = await refreshVisibility(model, async (repo) => {
      asked.push(repo);
      await Promise.resolve();

      return repo === 'o/a' ? 'public' : 'private';
    });

    expect(asked.sort()).toEqual(['o/a', 'o/b']);
    expect(result).toEqual({ 'o/a': 'public', 'o/b': 'private' });
    expect(visibilitySchema.parse(result)).toEqual(result);
  });

  it('leaves out a repository the lookup could not answer for and records the others', async () => {
    const model = modelOf({ 'posts/2024-05-01-a.md': doc('', 'https://github.com/o/a https://github.com/o/b') });
    const result = await refreshVisibility(model, async (repo) => {
      await Promise.resolve();

      return repo === 'o/a' ? 'public' : undefined;
    });

    expect(result).toEqual({ 'o/a': 'public' });
  });

  it('discovers repositories and gists referenced only via bibliography citations', () => {
    const refYear = 2024;
    const model = modelOf({ 'posts/2024-05-01-a.md': doc('', 'See.[^repo][^gist]') });
    const bibliography = buildBibliography(
      parseReferences([
        { URL: 'https://github.com/Example-Owner/Bib-Repo', id: 'repo', issued: { 'date-parts': [[refYear]] }, title: 'Bib Repo', type: 'software' },
        { URL: `https://gist.github.com/octocat/${publicGistId}`, id: 'gist', issued: { 'date-parts': [[refYear]] }, title: 'Bib Gist', type: 'webpage' },
      ]),
      model,
    );
    expect([...publishedRepoReferences(model, bibliography).keys()]).toEqual(['example-owner/bib-repo']);
    expect([...publishedGistReferences(model, bibliography).keys()]).toEqual([publicGistId]);
  });

  it('asks the lookup once per referenced gist and skips unresolved entries', async () => {
    const model = modelOf({ 'posts/2024-05-01-a.md': doc('', `https://gist.github.com/octocat/${publicGistId} https://gist.github.com/octocat/${secretGistId}`) });
    const result = await refreshGistVisibility(model, async (id) => {
      await Promise.resolve();

      return id === publicGistId ? 'public' : undefined;
    });

    expect(result).toEqual({ [publicGistId]: 'public' });
  });
});

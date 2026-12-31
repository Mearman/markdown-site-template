import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import { siteOrigin } from '../src/lib/analyse';

const year1984 = 1984;
const year2024 = 2024;
const fixtureReferences = parseReferences([
  { URL: 'https://github.com/x/y', id: 'xy', issued: { 'date-parts': [[year2024]] }, title: 'x/y', type: 'software' },
  { author: [{ family: 'Knuth', given: 'Donald E.' }], id: 'knuth1984', issued: { 'date-parts': [[year1984]] }, title: 'Literate programming', type: 'article-journal' },
]);

function run(files: Readonly<Record<string, string>>, options: { readonly extra?: readonly string[]; readonly references?: typeof fixtureReferences } = {}): ReturnType<typeof analyse> {
  const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });

  return analyse(model, new Set([...Object.keys(files), ...(options.extra ?? [])]), { references: options.references ?? fixtureReferences });
}

const post = (body: string, front = ''): string => `---\ntitle: T\npublished: true\n${front}---\n${body}\n`;

describe('post order', () => {
  const dated = (date: string, name: string, body: string): [string, string] => [`posts/${date}-${name}.md`, post(body)];

  it('fails a post that links to a post dated later, naming the file, line and both dates', () => {
    const result = run(Object.fromEntries([dated('2024-05-01', 'a', 'x\n[l](2024-06-01-b.md)'), dated('2024-06-01', 'b', 'b')]));

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({ file: 'posts/2024-05-01-a.md', kind: 'link-to-later-post', line: expect.any(Number) as number });
    expect(result.problems[0]?.message).toMatch(/2024-05-01.*2024-06-01/u);
  });

  it('accepts links to an earlier post and to a post of the same day', () => {
    const result = run(Object.fromEntries([dated('2024-05-01', 'a', '[l](2024-04-01-b.md) [m](2024-05-01-c.md)'), dated('2024-04-01', 'b', 'b'), dated('2024-05-01', 'c', 'c')]));

    expect(result.problems).toEqual([]);
  });

  it('fails a link to a later post that is not written yet, and by the site path as well as the file path', () => {
    const missing = run(Object.fromEntries([dated('2024-05-01', 'a', '[l](2024-06-01-later.md)')]));
    const byUrl = run(Object.fromEntries([dated('2024-05-01', 'a', '[l](/posts/b/)'), dated('2024-06-01', 'b', 'b')]));

    expect(missing.problems.map((p) => p.kind)).toEqual(['link-to-later-post']);
    expect(byUrl.problems.map((p) => p.kind)).toEqual(['link-to-later-post']);
  });

  it('does not apply to a page linking to a post or a post linking to a page', () => {
    const result = run({ 'pages/about.md': post('[l](../posts/2030-01-01-b.md)'), ...Object.fromEntries([dated('2024-05-01', 'a', '[l](../pages/about.md)'), dated('2030-01-01', 'b', 'b')]) });

    expect(result.problems).toEqual([]);
  });

  it('uses an Update heading date inside that section, resets on regular H2s, and checks heading validity and order', () => {
    const allowed = run(Object.fromEntries([
      dated('2024-05-01', 'a', 'Body\n\n## Update, 15 June 2024\n\n[ok](2024-06-01-b.md)\n[too-late](2024-07-01-c.md)'),
      dated('2024-06-01', 'b', 'b'),
      dated('2024-07-01', 'c', 'c'),
    ]));
    expect(allowed.problems.map((p) => ({ kind: p.kind, message: p.message }))).toEqual([
      { kind: 'link-to-later-post', message: 'posts/2024-05-01-a.md (2024-06-15) links to posts/2024-07-01-c.md, which is dated later (2024-07-01)' },
    ]);

    const reset = run(Object.fromEntries([
      dated('2024-05-01', 'a', '## Update, 15 June 2024\n\n[ok](2024-06-01-b.md)\n\n## Notes\n\n[reset](2024-06-01-b.md)'),
      dated('2024-06-01', 'b', 'b'),
    ]));
    expect(reset.problems.map((p) => p.kind)).toEqual(['link-to-later-post']);

    const badHeadings = run(Object.fromEntries([
      dated('2024-05-01', 'a', '## Update, 2024\n\n## Update, 1 April 2024\n\n## Update, 10 June 2024\n\n## Update, 1 June 2024'),
    ]));
    expect(badHeadings.problems.map((p) => p.kind)).toEqual(['invalid-update-date', 'update-date-order', 'update-date-order']);
  });
});

describe('analyse', () => {
  it('links to an existing page without a problem', () => {
    const result = run({ 'pages/about.md': post('# Hi\n'), 'posts/2024-05-01-a.md': post('[x](../pages/about.md#hi)') });
    expect(result.problems).toEqual([]);
    expect(result.edges).toContainEqual({ from: 'post:a', kind: 'link', to: 'page:about' });
  });

  it('makes a link to a missing content page a ghost, not a problem', () => {
    const result = run({ 'posts/2024-05-01-a.md': post('[x](2024-04-01-earlier.md)') });
    expect(result.problems).toEqual([]);
    expect(result.ghosts).toEqual([{ id: 'post:earlier', referrers: ['post:a'], state: 'missing', target: 'posts/2024-04-01-earlier.md' }]);
  });

  it('fails each break kind in one report', () => {
    const result = run({
      'pages/about.md': post('# Hi\n'),
      'posts/2024-05-01-a.md': post('[a](../pages/about.md#nope) [b](../pages/ABOUT.md) [c](missing.png) [d](../../outside.md) [e](/nowhere/) [f](2024-04-01-earlier.md#top)'),
    });
    expect(result.problems.map((p) => p.kind).sort()).toEqual(['case-mismatch', 'escapes-tree', 'fragment-into-ghost', 'missing-fragment', 'missing-target', 'unknown-site-url']);
  });

  it('normalises externals, and a name with no page is a plain tag, never a ghost', () => {
    const result = run({ 'posts/2024-05-01-a.md': post('[g](https://GitHub.com/x/y/#frag) [h](https://github.com/x/y)', 'tags: [no-page]\n') });
    expect(result.ghosts).toEqual([]);
    expect(result.edges).toContainEqual({ from: 'post:a', kind: 'tag', to: 'tag:no-page' });
    expect([...result.externals.keys()]).toEqual(['https://github.com/x/y']);
  });

  it('resolves site-origin links and keeps assets that exist', () => {
    const result = run({ 'pages/about.md': post('# A\n'), 'posts/2024-05-01-a.md': post(`[a](${siteOrigin}/pages/about/) ![i](a/fig.svg)`) }, { extra: ['posts/a/fig.svg'] });
    expect(result.problems).toEqual([]);
  });

  it('treats ancestors of a tag as implicit and adds parent edges', () => {
    const result = run({ 'posts/2024-05-01-a.md': post('body', 'tags: [x/y/z, known/deep]\n') });
    expect(result.ghosts).toEqual([]);
    const parents = result.edges.filter((e) => e.kind === 'parent').map((e) => `${e.from}>${e.to}`).sort();
    expect(parents).toEqual(['tag:known/deep>tag:known', 'tag:x/y/z>tag:x/y', 'tag:x/y>tag:x']);
  });

  it('rejects a topics key in front matter, since a tag with a page is the only topic', () => {
    expect(() => run({ 'posts/2024-05-01-a.md': post('body', 'topics: [ai]\n') })).toThrow(/topics/);
  });

  it('checks footnote citations against the shared bibliography and rejects unknown keys', () => {
    const files = {
      'pages/about.md': post('# A\n'),
      'posts/2024-05-01-a.md': post('Cited.[^knuth1984] Missing.[^nobody]'),
    };
    const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });
    const result = analyse(model, new Set(Object.keys(files)), { references: fixtureReferences });
    expect(result.problems.map((p) => p.kind)).toEqual(['unknown-citation']);
  });

  it('accepts a plain link to an unpublished page but rejects a fragment into it', () => {
    const files = {
      'posts/2024-05-01-draft.md': '---\ntitle: D\n---\n# Heading\n',
      'posts/2024-05-02-live.md': post('[plain](2024-05-01-draft.md) [deep](2024-05-01-draft.md#heading)'),
    };
    const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });
    const result = analyse(model, new Set(Object.keys(files)));
    expect(result.problems.map((p) => p.kind)).toEqual(['fragment-into-unpublished']);
  });

  it('validates fragments against an unlisted page instead of treating it as unpublished', () => {
    const files = {
      'posts/2024-05-01-unlisted.md': '---\ntitle: U\npublished: unlisted\n---\n# Heading\n',
      'posts/2024-05-02-live.md': post('[ok](2024-05-01-unlisted.md#heading) [bad](2024-05-01-unlisted.md#missing)'),
    };
    const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });
    const result = analyse(model, new Set(Object.keys(files)));
    expect(result.problems.map((p) => p.kind)).toEqual(['missing-fragment']);
  });
});

describe('ghost typo hints', () => {
  const live = (name: string, front = 'published: true\n'): [string, string] => [`posts/2024-04-01-${name}.md`, `---\ntitle: ${name}\n${front}---\nbody\n`];
  const linking = (target: string): [string, string] => ['posts/2024-05-01-a.md', post(`[l](${target})`)];

  it('hints at the nearest existing post for a near-miss link, naming the referrer and both paths', () => {
    const result = run(Object.fromEntries([live('hello-world'), linking('2024-04-01-hello-wrld.md')]));

    expect(result.hints).toEqual([{ file: 'posts/2024-05-01-a.md', message: 'posts/2024-04-01-hello-wrld.md is not written; did you mean posts/2024-04-01-hello-world.md?' }]);
    expect(result.ghosts[0]?.nearest).toEqual({ path: 'posts/2024-04-01-hello-world.md', published: true, url: '/posts/hello-world/' });
  });

  it('hints at a near-miss topic slug', () => {
    const result = run(Object.fromEntries([['topics/machine-learning.md', post('t')], ['posts/2024-05-01-a.md', post('x', 'tags: [machine-learnin]\n')], linking('../topics/machine-learnin.md')]));

    expect(result.hints.map((h) => h.message)).toEqual(['topics/machine-learnin.md is not written; did you mean topics/machine-learning.md?']);
  });

  it('reports an unpublished nearest page in the hint but marks it so a page never shows it', () => {
    const result = run(Object.fromEntries([live('hello-world', ''), linking('2024-04-01-hello-wrld.md')]));

    expect(result.hints).toHaveLength(1);
    expect(result.ghosts[0]?.nearest?.published).toBe(false);
  });

  it('marks an unlisted nearest page as unlisted in the ghost hint so pages hide it', () => {
    const files = {
      'posts/2024-04-01-secret-topic.md': '---\ntitle: Secret\npublished: unlisted\n---\nbody\n',
      'posts/2024-05-01-live.md': post('[typo](2024-04-01-secret-tpic.md)'),
    };
    const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });
    const result = analyse(model, new Set(Object.keys(files)));
    expect(result.ghosts[0]?.nearest?.published).toBe('unlisted');
  });

  it('leaves an intentional ghost alone', () => {
    const result = run(Object.fromEntries([live('hello-world'), linking('2024-04-01-a-chapter-for-later.md')]));

    expect(result.hints).toEqual([]);
    expect(result.ghosts[0]?.nearest).toBeUndefined();
  });

  it('does not compare across kinds', () => {
    const result = run(Object.fromEntries([['pages/hello-world.md', post('p')], linking('2024-04-01-hello-wrld.md')]));

    expect(result.hints).toEqual([]);
  });
});

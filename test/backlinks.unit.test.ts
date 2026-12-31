import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { backlinksByUrl } from '../src/lib/backlinks';
import { buildModel } from '../src/lib/model';
import type { Publication } from '../src/lib/schema';

const page = (title: string, published: Publication, body: string): string => `---\ntitle: ${title}\npublished: ${String(published)}\n---\n${body}\n`;

const files = {
  'pages/about.md': page('About', true, '# About\n'),
  'posts/2024-05-01-base.md': page('Base', true, 'No links out.'),
  'posts/2024-05-02-newer.md': page('Newer', true, 'Builds on [base](2024-05-01-base.md) and [again](2024-05-01-base.md#x) and [itself](2024-05-02-newer.md).'),
  'posts/2024-05-03-newest.md': page('Newest', true, 'See [base](2024-05-01-base.md) and the [about page](../pages/about.md).'),
  'posts/2024-05-04-draft.md': page('SECRET draft', false, 'Mentions [base](2024-05-01-base.md) and [about](../pages/about.md).'),
  'posts/2024-05-05-hidden.md': page('Hidden target', false, 'A draft nobody links to.'),
};

function build(): ReturnType<typeof backlinksByUrl> {
  const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });

  return backlinksByUrl(model, analyse(model, new Set(Object.keys(files))));
}

describe('backlinksByUrl', () => {
  it('lists the published documents that link to a target, newest first, each once', () => {
    expect(build().get('/posts/base/')?.map((doc) => doc.title)).toEqual(['Newest', 'Newer']);
  });

  it('never lists a draft, and never a document linking to itself', () => {
    const everything = [...build().values()].flat().map((doc) => doc.title);
    expect(everything).not.toContain('SECRET draft');
    expect(build().get('/posts/newer/')).toBeUndefined();
  });

  it('keys by the target page, including a page that is not a post', () => {
    expect(build().get('/pages/about/')?.map((doc) => doc.title)).toEqual(['Newest']);
  });

  it('has no entry for a document nothing published links to', () => {
    expect(build().has('/posts/newest/')).toBe(false);
    expect(build().has('/posts/hidden/')).toBe(false);
  });

  it('excludes unlisted referrers from backlinks while showing listed referrers on an unlisted target', () => {
    const unlistedFiles = {
      'posts/2024-05-01-base.md': page('Base', true, 'Body.'),
      'posts/2024-05-02-unlisted-target.md': page('Unlisted target', 'unlisted', 'Links to [base](2024-05-01-base.md).'),
      'posts/2024-05-03-unlisted-referrer.md': page('Unlisted referrer', 'unlisted', 'Links to [base](2024-05-01-base.md) and [target](2024-05-02-unlisted-target.md).'),
      'posts/2024-05-04-listed-referrer.md': page('Listed referrer', true, 'Links to [target](2024-05-02-unlisted-target.md).'),
    };
    const model = buildModel({ files: new Map(Object.entries(unlistedFiles)), repos: [] });
    const found = backlinksByUrl(model, analyse(model, new Set(Object.keys(unlistedFiles))));

    expect(found.get('/posts/base/')).toBeUndefined();
    expect(found.get('/posts/unlisted-target/')?.map((doc) => doc.title)).toEqual(['Listed referrer']);
  });
});

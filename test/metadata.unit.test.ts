import { describe, expect, it } from 'vitest';

import { buildModel } from '../src/lib/model';
import { firstParagraph, metadataFor, subtitleFor } from '../src/lib/metadata';
import type { Publication } from '../src/lib/schema';
import { siteOrigin } from '../src/lib/analyse';

function doc(path: string, front: string, body: string, published: Publication = true): ReturnType<typeof buildModel>['docs'][number] {
  const model = buildModel({ files: new Map([[path, `---\ntitle: T\npublished: ${String(published)}\n${front}---\n${body}\n`]]), repos: [] });
  const [first] = model.docs;
  if (first === undefined) {
    throw new Error('fixture produced no document');
  }

  return first;
}

const repeats = 80;
const longLimit = 210;

/* The first call in the file loads what metadata is built from, which on a loaded machine running the suite twice over outlasts the default limit. */
const firstCallTimeout = 30_000;

describe('metadataFor', () => {
  it('gives a page with its own artwork the same card size as a title card', { timeout: firstCallTimeout }, () => {
    const meta = metadataFor(doc('posts/2024-05-01-a.md', 'image: /graphics/a.svg\n', 'Hello.'));
    expect(meta.openGraph).toMatchObject({ images: [{ height: 630, width: 1200 }] });
  });

  it('describes a post as an article with date, section and tags', () => {
    const meta = metadataFor(doc('posts/2024-05-01-a.md', 'tags: [ai, x]\n', 'First paragraph.'));
    expect(meta.openGraph).toMatchObject({ publishedTime: '2024-05-01', section: 'ai', tags: ['ai', 'x'], type: 'article', url: '/posts/a/' });
    expect(meta.openGraph).not.toHaveProperty('authors');
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(meta.alternates?.canonical).toBe('/posts/a/');
    expect(meta.robots).toBeUndefined();
  });

  it('sets noindex, nofollow on an unlisted post while keeping its OpenGraph and Twitter cards', () => {
    const meta = metadataFor(doc('posts/2024-05-02-u.md', 'tags: [ai]\n', 'First paragraph.', 'unlisted'));
    expect(meta.robots).toEqual({ follow: false, index: false });
    expect(meta.openGraph).toMatchObject({ images: [{ alt: 'T', height: 630, url: `${siteOrigin}/og/posts/u.png`, width: 1200 }], url: '/posts/u/' });
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', images: [`${siteOrigin}/og/posts/u.png`] });
  });

  it('describes a page as a website', () => {
    expect(metadataFor(doc('pages/x.md', '', 'Hello.')).openGraph).toMatchObject({ type: 'website' });
  });

  it('prefers front matter, falls back to the first paragraph and fails when neither exists', () => {
    expect(metadataFor(doc('pages/x.md', 'description: Given\n', 'Body.')).description).toBe('Given');
    expect(metadataFor(doc('pages/x.md', '', 'Body here.')).description).toBe('Body here.');
    expect(() => metadataFor(doc('pages/x.md', '', '# Heading only'))).toThrow(/needs a description/);
  });

  it('cuts a long first paragraph at a word boundary', () => {
    const text = firstParagraph('word '.repeat(repeats));
    expect(text?.endsWith('…')).toBe(true);
    expect(text?.length).toBeLessThan(longLimit);
  });
});

describe('subtitleFor', () => {
  it('is the authored description', () => {
    expect(subtitleFor(doc('posts/2024-05-01-a.md', 'description: The clause the title leaves out.\n', 'Body.'))).toBe('The clause the title leaves out.');
  });

  it('is nothing without an authored description, so the first paragraph is not shown twice', () => {
    expect(subtitleFor(doc('posts/2024-05-01-a.md', '', 'First paragraph.'))).toBeUndefined();
  });
});

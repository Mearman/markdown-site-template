import { toString as nodeText } from 'mdast-util-to-string';
import type { Metadata } from 'next';

import { parseMarkdown } from './analyse';
import { isUnlisted } from './model';
import type { Doc } from './model';
import { ogSize, ogUrl } from './og';
import { siteName } from './site-name';

const descriptionLimit = 200;

/**
 * The first paragraph of a body as plain text, cut at a word boundary.
 * @param body - Markdown source.
 * @returns The trimmed text, or `undefined` when the body has no paragraph.
 */
export function firstParagraph(body: string): string | undefined {
  const paragraph = parseMarkdown(body).children.find((node) => node.type === 'paragraph');
  if (paragraph === undefined) {
    return undefined;
  }
  const text = nodeText(paragraph).replaceAll(/\s+/g, ' ').trim();
  if (text.length <= descriptionLimit) {
    return text === '' ? undefined : text;
  }
  const cut = text.lastIndexOf(' ', descriptionLimit);

  return `${text.slice(0, cut > 0 ? cut : descriptionLimit)}…`;
}

/**
 * The subtitle shown under a document's title: its authored `description` and nothing else. The first-paragraph fallback that `metadataFor` uses is never a subtitle, because the paragraph is already the first thing the article shows.
 * @param doc - A document.
 * @returns The authored description, or `undefined` when the front matter has none.
 */
export function subtitleFor(doc: Pick<Doc, 'data'>): string | undefined {
  return doc.data.description;
}

/**
 * Complete OpenGraph, Twitter and canonical metadata for a published document. Unlisted documents carry `noindex, nofollow` robots metadata while retaining their OpenGraph and Twitter cards.
 * @param doc - A published document.
 * @returns Next.js metadata with absolute URLs, resolved against `metadataBase`.
 * @throws Error - when the document has neither a `description` nor a paragraph to derive one from.
 */
export function metadataFor(doc: Doc): Metadata {
  const description = doc.data.description ?? firstParagraph(doc.body);
  if (description === undefined) {
    throw new Error(`${doc.path}: a published page needs a description or a first paragraph`);
  }
  const isPost = doc.kind === 'post';
  const { tags } = doc.data;
  const openGraph: NonNullable<Metadata['openGraph']> = isPost
    ? {
        ...(doc.date === undefined ? {} : { publishedTime: doc.date }),
        ...(tags[0] === undefined ? {} : { section: tags[0] }),
        tags,
        type: 'article',
      }
    : { type: 'website' };

  return {
    alternates: { canonical: doc.url },
    description,
    openGraph: { ...openGraph, description, images: [ogImage(doc.url, doc.title)], locale: 'en_GB', siteName, title: doc.title, url: doc.url },
    ...(isUnlisted(doc) ? { robots: { follow: false, index: false } } : {}),
    title: doc.title,
    twitter: { card: 'summary_large_image', description, images: [ogUrl(doc.url)], title: doc.title },
  };
}

function ogImage(url: string, alt: string): { readonly alt: string; readonly height: number; readonly url: string; readonly width: number } {
  return { alt, ...ogSize, url: ogUrl(url) };
}

export interface PlainPage {
  readonly description: string;
  /* `false` for a page search engines should skip: it also gets no generated image, so a placeholder or redirect page carries nothing of its own. */
  readonly index?: boolean;
  readonly title: string;
  readonly url: string;
}

/**
 * Metadata for a generated page that is not a document: home, indexes, listings, the graph and ghost pages.
 * @param page - Its title, description and site path, and `index: false` for a page search engines should skip, which also leaves it without an image.
 * @returns Next.js metadata with the same OpenGraph and Twitter fields as a document.
 */
export function plainMetadata(page: PlainPage): Metadata {
  return {
    alternates: { canonical: page.url },
    description: page.description,
    openGraph: { description: page.description, ...(page.index === false ? {} : { images: [ogImage(page.url, page.title)] }), locale: 'en_GB', siteName, title: page.title, type: 'website', url: page.url },
    ...(page.index === false ? { robots: { follow: false, index: false } } : {}),
    title: page.title,
    twitter: { card: 'summary_large_image', description: page.description, ...(page.index === false ? {} : { images: [ogUrl(page.url)] }), title: page.title },
  };
}

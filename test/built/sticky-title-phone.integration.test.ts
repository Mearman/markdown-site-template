import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { maxPinnedTitleLines, pinnedTitleFontSize, pinnedTitleLineHeight } from '../../src/lib/pinned-title';
import { pinnedTitleLines } from '../../src/lib/quality/title-lines';
import { getSite } from '../../src/lib/site';
import { builtCss, mediaBlocks, out } from '../support/built-css';

/* Declarations that cut a title short: a line clamp, an ellipsis, or a height cap. */
const cutting = [/(?:^|;)(?:-webkit-)?line-clamp:(?!none)/, /(?:^|;)text-overflow:ellipsis/, /(?:^|;)max-height:(?!none)/];

const site = getSite();
const documents = [...site.published.values()];

function page(url: string): string {
  return readFileSync(join(out, url, 'index.html'), 'utf8');
}

/**
 * Markup's text with the entities React writes decoded, so it compares with the source text as a reader sees it.
 * @param markup - HTML.
 * @returns The text, tags removed.
 */
function text(markup: string): string {
  return markup
    .replaceAll(/<[^>]*>/g, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

/**
 * The classes and attribute names of an element's opening tag.
 * @param tag - The opening tag.
 * @returns Its class names and the names of its attributes.
 */
function marks(tag: string): { readonly attributes: ReadonlySet<string>; readonly classes: ReadonlySet<string> } {
  return {
    attributes: new Set([...tag.matchAll(/\s([\w-]+)=/g)].map((match) => match[1] ?? '')),
    classes: new Set((/\sclass="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/).filter((name) => name !== '')),
  };
}

/* A post page, and the opening tags of its title heading and the heading's link, which every post page shares. */
const sample = documents.find((doc) => doc.kind === 'post');
if (sample === undefined) {
  throw new Error('the build has no published post');
}
const samplePage = page(sample.url);
const pinned = /<div[^>]*data-sticky-title=""[^>]*>[\s\S]*?(<h1\b[^>]*>)\s*(<a\b[^>]*>)/.exec(samplePage);
if (pinned === null) {
  throw new Error(`${sample.path} has no pinned title heading with a link`);
}
const titleElements = [pinned[1] ?? '', pinned[2] ?? ''].map(marks);

/**
 * Whether one selector of a rule picks out the title heading or its link: it names the pinned block, or its last compound, with the conditions inside `:where()` and `:is()` counted as its own, asks only for classes and attributes one of those elements has.
 * @param selector - One selector of a rule's selector list.
 * @returns Whether it selects the title.
 */
function selectsTitle(selector: string): boolean {
  if (selector.includes('[data-sticky-title]')) {
    return true;
  }
  // `:where()` and `:is()` add their conditions to the element they follow, so they are unwrapped before every other pseudo-class and pseudo-element is dropped.
  const subject = selector.replaceAll(/:(?:where|is)\(([^)]*)\)/g, '$1').replaceAll(/::?[\w-]+(?:\([^)]*\))?/g, '').trim().split(/[\s>+~]+/).at(-1) ?? '';
  const classes = [...subject.matchAll(/\.([\w-]+)/g)].map((match) => match[1] ?? '');
  const attributes = [...subject.matchAll(/\[([\w-]+)/g)].map((match) => match[1] ?? '');
  if (classes.length === 0) {
    return false;
  }

  return titleElements.some((element) => classes.every((name) => element.classes.has(name)) && attributes.every((name) => element.attributes.has(name)));
}

describe('the title and subtitle in the built output', () => {
  it('renders the authored description of every published document as a subtitle after the pinned title', () => {
    const described = documents.filter((doc) => doc.data.description !== undefined);
    expect(described.length).toBeGreaterThan(0);
    for (const doc of described) {
      const html = page(doc.url);
      const after = html.slice(html.indexOf('data-sticky-title=""'));
      const subtitle = /<p\b[^>]*data-subtitle=""[^>]*>([\s\S]*?)<\/p>/.exec(after.slice(after.indexOf('</h1>')));
      expect(subtitle, doc.path).not.toBeNull();
      expect(text(subtitle?.[1] ?? ''), doc.path).toBe(doc.data.description);
    }
  });

  it('keeps the subtitle out of the pinned block, so pinning costs only the title', () => {
    const block = /<div[^>]*data-sticky-title=""[^>]*>([\s\S]*?)<\/h1>\s*<\/div>/.exec(samplePage)?.[1];
    expect(block).toBeDefined();
    expect(block).not.toContain('data-subtitle');
  });

  it('has no stylesheet rule that clamps, cuts or ellipsises the title', () => {
    const offending = [...builtCss().matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((match) => cutting.some((pattern) => pattern.test(match[2] ?? '')))
      .filter((match) => (match[1] ?? '').split(',').some(selectsTitle))
      .map((match) => match[0]);
    expect(offending).toEqual([]);
  });

  it('sets the pinned title on a phone at the size and line height the title-length rule measures', () => {
    const declarations = mediaBlocks(builtCss(), 'screen and (max-width: 767px)').flatMap((block) => [...block.matchAll(/\[data-sticky-title\] h1\{([^}]*)\}/g)].map((match) => match[1] ?? ''));
    expect(declarations).toContainEqual(expect.stringContaining(`font-size:${String(pinnedTitleFontSize)}px`));
    expect(declarations).toContainEqual(expect.stringContaining(`line-height:${String(pinnedTitleLineHeight)}`));
  });

  it('keeps every title, published or not, within the lines the pinned title on a phone may take', () => {
    expect(site.model.docs.length).toBeGreaterThan(0);
    const over = site.model.docs.filter((doc) => pinnedTitleLines(doc.title) > maxPinnedTitleLines).map((doc) => `${doc.path}: ${String(pinnedTitleLines(doc.title))} lines, ${doc.title}`);
    expect(over).toEqual([]);
  });
});

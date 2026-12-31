import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { tagEntries, topicEntries } from '../src/lib/sidebar';
import { siteOrigin } from '../src/lib/analyse';

/* The first page import transforms and loads the renderer, highlighter and citation engines, while the rest of the suite competes for the same processors. */
const coldStartMilliseconds = 300_000;
const unlistedPostMarker = 'zz-unlisted-post-marker';
const unlistedPageMarker = 'zz-unlisted-page-marker';
const unlistedTopicMarker = 'zzUnlistedTopicMarker';
const unlistedDraftMarker = 'zz-unlisted-draft-marker';
const unlistedOnlyTag = 'zz-unlisted-only-tag';

const files: Readonly<Record<string, string>> = {
  'pages/secret-page.md': `---\ntitle: ${unlistedPageMarker} page\npublished: unlisted\n---\n# ${unlistedPageMarker} page\n\n${unlistedPageMarker} body.\n`,
  'posts/2024-04-02-unlisted-draft.md': `---\ntitle: ${unlistedDraftMarker} draft\n---\n# ${unlistedDraftMarker} draft\n\n${unlistedDraftMarker} body.\n`,
  'posts/2024-05-01-listed.md': '---\ntitle: Listed Base\npublished: true\naliases: [Public Alias]\ntags: [public-tag, shared-tag-topic]\n---\n# Listed Base\n\nListed base body.\n',
  'posts/2024-05-04-linker.md': '---\ntitle: Listed Linker\npublished: true\ntags: [public-tag]\n---\n# Listed Linker\n\nReads [base](2024-05-01-listed.md) and [secret](2024-05-03-secret-unlisted.md).\n',
  'posts/2024-05-03-secret-unlisted.md': [
    '---',
    `title: ${unlistedPostMarker} title`,
    'published: unlisted',
    'aliases: [Hidden Alias]',
    'redirectFrom: [old-secret]',
    `tags: [public-tag, ${unlistedOnlyTag}]`,
    '---',
    `# ${unlistedPostMarker} title`,
    '',
    `${unlistedPostMarker} body linking to [base](2024-05-01-listed.md), [draft](2024-04-02-unlisted-draft.md) and [missing](2024-04-01-unlisted-missing.md).`,
    '',
  ].join('\n'),
  'topics/shared-tag-topic.md': `---\ntitle: ${unlistedTopicMarker} topic\ndescription: ${unlistedTopicMarker} description.\npublished: unlisted\n---\n# ${unlistedTopicMarker} topic\n\n${unlistedTopicMarker} topic body.\n`,
};

const root = mkdtempSync(join(tmpdir(), 'unlisted-'));

beforeAll(() => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  process.env.SITE_ROOT = root;
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
  delete process.env.SITE_ROOT;
});

async function pageMarkup(url: string): Promise<string> {
  const { default: Page } = await import('../app/[[...slug]]/page');
  const slug = url.split('/').filter((part) => part !== '');

  return renderToStaticMarkup(createElement(MantineProvider, null, await Page({ params: Promise.resolve({ slug }) })));
}

describe('unlisted publishing', () => {
  it('serves unlisted posts, pages, topics and redirects directly without Search indexing or archive/broken tag links', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);

    expect(urls).toContain('/posts/secret-unlisted/');
    expect(urls).toContain('/posts/old-secret/');
    expect(urls).toContain('/pages/secret-page/');
    expect(urls).toContain('/topics/shared-tag-topic/');

    const postHtml = await pageMarkup('/posts/secret-unlisted/');
    expect(postHtml).toContain(`${unlistedPostMarker} title`);
    expect(postHtml).toContain(`${unlistedPostMarker} body`);
    expect(postHtml).not.toContain('data-pagefind-body');
    expect(postHtml).not.toContain('data-pagefind-meta');
    expect(postHtml).not.toContain('data-aliases');
    expect(postHtml).not.toContain('Hidden Alias');
    expect(postHtml).toMatch(/<time\b[^>]*datetime="2024-05-03"[^>]*>2024-05-03<\/time>/i);
    expect(postHtml).not.toContain('href="/posts/2024/');
    expect(postHtml).toContain('href="/tags/public-tag/"');
    expect(postHtml).toContain(`<span>#${unlistedOnlyTag}</span>`);
    expect(postHtml).not.toContain(`href="/tags/${unlistedOnlyTag}/"`);
    expect(postHtml).toContain('href="/posts/listed/"');
    expect(postHtml).toContain('Linked from');
    expect(postHtml).toContain('Listed Linker');

    const redirectHtml = await pageMarkup('/posts/old-secret/');
    expect(redirectHtml).toContain('http-equiv="refresh"');
    expect(redirectHtml).not.toContain('data-pagefind-body');

    const pageHtml = await pageMarkup('/pages/secret-page/');
    expect(pageHtml).toContain(`${unlistedPageMarker} body`);
    expect(pageHtml).not.toContain('data-pagefind-body');
    expect(pageHtml).not.toContain('data-pagefind-meta');

    const listedHtml = await pageMarkup('/posts/listed/');
    expect(listedHtml).toContain('data-pagefind-body');
    expect(listedHtml).toContain('data-pagefind-meta="kind:post"');
    expect(listedHtml).toContain('data-pagefind-meta="aliases[data-aliases]"');
    expect(listedHtml).toContain('Public Alias');
  }, coldStartMilliseconds);

  it('adds noindex, nofollow robots metadata while preserving OpenGraph and Twitter cards on unlisted pages', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const entries = [
      [['posts', 'secret-unlisted'], `${unlistedPostMarker} title`, `${siteOrigin}/og/posts/secret-unlisted.png`],
      [['pages', 'secret-page'], `${unlistedPageMarker} page`, `${siteOrigin}/og/pages/secret-page.png`],
      [['topics', 'shared-tag-topic'], `${unlistedTopicMarker} Topic`, `${siteOrigin}/og/topics/shared-tag-topic.png`],
    ] as const;
    const metas = await Promise.all(entries.map(async ([slug, title, ogImage]) => ({ meta: await generateMetadata({ params: Promise.resolve({ slug: [...slug] }) }), ogImage, title })));
    for (const { meta, ogImage, title } of metas) {
      expect(meta.robots).toEqual({ follow: false, index: false });
      expect(meta.openGraph?.images).toEqual([{ alt: title, height: 630, url: ogImage, width: 1200 }]);
      expect(meta.twitter?.images).toEqual([ogImage]);
    }
    const redirectMeta = await generateMetadata({ params: Promise.resolve({ slug: ['posts', 'old-secret'] }) });
    expect(redirectMeta.robots).toEqual({ follow: false, index: false });
  }, coldStartMilliseconds);

  it('excludes unlisted items from listings, archives, sidebar, graph, local graphs and listed backlinks', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const { getSite } = await import('../src/lib/site');
    const site = getSite();
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);

    expect(urls).not.toContain('/posts/2024/05/03/');
    expect(urls).not.toContain(`/tags/${unlistedOnlyTag}/`);
    expect(urls).not.toContain(`/topics/${unlistedOnlyTag}/`);

    const publicListingUrls = ['/', '/posts/', '/posts/2024/', '/posts/2024/05/', '/posts/2024/05/01/', '/posts/2024/05/04/', '/topics/', '/tags/', '/tags/public-tag/', '/tags/shared-tag-topic/'];
    const publicMarkup = (await Promise.all(publicListingUrls.map(pageMarkup))).join('\n');
    for (const secret of [unlistedPostMarker, unlistedPageMarker, unlistedTopicMarker, unlistedDraftMarker, unlistedOnlyTag, 'Hidden Alias', '/posts/secret-unlisted/', '/posts/old-secret/', '/pages/secret-page/']) {
      expect(publicMarkup).not.toContain(secret);
    }

    const sidebar = [...topicEntries(site.topics, site.model.topics), ...tagEntries(site.tags)];
    expect(sidebar.map((entry) => entry.path)).toEqual(['public-tag', 'shared-tag-topic']);

    const graphJson = JSON.stringify(site.graph);
    for (const secret of [unlistedPostMarker, unlistedPageMarker, unlistedTopicMarker, unlistedDraftMarker, unlistedOnlyTag, 'secret-unlisted', 'secret-page', '/topics/shared-tag-topic/']) {
      expect(graphJson).not.toContain(secret);
    }
    expect(site.graph.nodes.some((node) => node.id === 'tag:shared-tag-topic')).toBe(true);
    expect(site.graph.nodes.some((node) => node.id === 'topic:shared-tag-topic')).toBe(false);

    const listedHtml = await pageMarkup('/posts/listed/');
    expect(listedHtml).toContain('Listed Linker');
    expect(listedHtml).not.toContain(unlistedPostMarker);
    expect(site.backlinks.get('/posts/listed/')?.map((doc) => doc.slug)).toEqual(['linker']);

    const linkerHtml = await pageMarkup('/posts/linker/');
    expect(linkerHtml).toContain('href="/posts/secret-unlisted/"');
    const linkerPanel = /<figure[^>]*data-local-graph[\s\S]*?<\/figure>/u.exec(linkerHtml)?.[0] ?? '';
    expect(linkerPanel).not.toBe('');
    expect(linkerPanel).not.toContain('secret-unlisted');
    expect(linkerPanel).not.toContain(unlistedPostMarker);
  }, coldStartMilliseconds);

  it('serves silent placeholder pages for unlisted links to drafts and missing targets, and keeps unlisted topics from hijacking tags', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const { getSite } = await import('../src/lib/site');
    const site = getSite();
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);

    expect(urls).toContain('/posts/unlisted-draft/');
    expect(urls).toContain('/posts/unlisted-missing/');

    const ghostPages = await Promise.all(['/posts/unlisted-draft/', '/posts/unlisted-missing/'].map(pageMarkup));
    for (const ghostHtml of ghostPages) {
      expect(ghostHtml).toContain('This page is not written yet.');
      expect(ghostHtml).not.toContain('Linked from');
      expect(ghostHtml).not.toContain(unlistedDraftMarker);
      expect(ghostHtml).not.toContain(unlistedPostMarker);
    }
    expect(JSON.stringify(site.graph)).not.toContain('unlisted-draft');
    expect(JSON.stringify(site.graph)).not.toContain('unlisted-missing');

    const tagHtml = await pageMarkup('/tags/shared-tag-topic/');
    expect(tagHtml).not.toContain('http-equiv="refresh"');
    expect(tagHtml).toContain('Listed Base');
    expect(tagHtml).not.toContain(unlistedTopicMarker);

    const unlistedTopicHtml = await pageMarkup('/topics/shared-tag-topic/');
    expect(unlistedTopicHtml).not.toContain('http-equiv="refresh"');
    expect(unlistedTopicHtml).toContain(`${unlistedTopicMarker} topic body.`);
    expect(unlistedTopicHtml).toContain('Listed Base');
    expect(unlistedTopicHtml).not.toContain('data-pagefind-body');
  }, coldStartMilliseconds);
});

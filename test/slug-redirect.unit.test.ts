import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ogCards } from '../src/lib/og';
import { getSite } from '../src/lib/site';

/* The first page import loads the renderer, highlighter and citation engines. */
const coldStartMilliseconds = 60_000;

const files: Readonly<Record<string, string>> = {
  'posts/2024-05-01-hello-world.md': '---\ntitle: Greetings\npublished: true\nslug: greetings\nredirectFrom: [salutations]\naliases: [Warm Welcome]\ntags: [notes]\n---\n# Greetings\n\nBody.\n',
  'posts/2024-05-02-pointer.md': '---\ntitle: Pointer\npublished: true\ntags: [notes]\n---\nSee [the greeting](2024-05-01-hello-world.md#greetings).\n',
  'posts/2024-05-03-quiet.md': '---\ntitle: Quiet draft\nslug: hushed\naliases: [Secret Name]\n---\nBody.\n',
};

const root = mkdtempSync(join(tmpdir(), 'slug-redirect-'));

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

  return renderToStaticMarkup(createElement(MantineProvider, null, await Page({ params: Promise.resolve({ slug: url.split('/').filter((part) => part !== '') }) })));
}

async function staticUrls(): Promise<readonly string[]> {
  const { generateStaticParams } = await import('../app/[[...slug]]/page');

  return generateStaticParams().map(({ slug }) => (slug === undefined || slug.length === 0 ? '/' : `/${slug.join('/')}/`));
}

describe('a slug override in a built site', () => {
  it('serves the post at its override and a redirect at its filename URL and each former slug, but nothing for a draft', async () => {
    const urls = await staticUrls();

    expect(urls).toEqual(expect.arrayContaining(['/posts/greetings/', '/posts/hello-world/', '/posts/salutations/', '/posts/warm-welcome/']));
    expect(urls).not.toContain('/posts/quiet/');
    expect(urls).not.toContain('/posts/hushed/');
    expect(urls).not.toContain('/posts/secret-name/');
  }, coldStartMilliseconds);

  it('renders the post at its override', async () => {
    expect(await pageMarkup('/posts/greetings/')).toContain('Greetings');
  }, coldStartMilliseconds);

  it('gives the search index both forms of each alias in a hidden element that shows readers nothing, and leaves it off redirects', async () => {
    const markup = await pageMarkup('/posts/greetings/');
    const element = /<span[^>]*data-pagefind-meta="aliases\[data-aliases\]"[^>]*><\/span>/u.exec(markup)?.[0];

    expect(element).toBeDefined();
    expect(element).toContain('hidden=""');
    expect(element).toContain('data-aliases="Warm Welcome, warm-welcome"');
    expect(markup).not.toMatch(/>[^<]*Warm Welcome[^<]*</u);
    expect(await pageMarkup('/posts/warm-welcome/')).not.toContain('data-aliases');
  }, coldStartMilliseconds);

  it('sends each former URL to the current one with a refresh and a link, and marks it not to be indexed with the current URL as canonical', async () => {
    const { generateMetadata } = await import('../app/[[...slug]]/page');
    const formers = ['/posts/hello-world/', '/posts/salutations/', '/posts/warm-welcome/'];
    const rendered = await Promise.all(formers.map(async (former) => ({ former, markup: await pageMarkup(former), metadata: await generateMetadata({ params: Promise.resolve({ slug: former.split('/').filter((part) => part !== '') }) }) })));
    for (const { former, markup, metadata } of rendered) {
      expect(markup, former).toMatch(/<meta content="0;url=\/posts\/greetings\/" http-equiv="refresh"\/>/u);
      expect(markup, former).toContain('href="/posts/greetings/"');
      expect(metadata.alternates?.canonical, former).toBe('/posts/greetings/');
      expect(metadata.robots, former).toEqual({ follow: false, index: false });
    }
  }, coldStartMilliseconds);

  it('rewrites a relative .md link in prose to the override, keeping its fragment', async () => {
    const markup = await pageMarkup('/posts/pointer/');

    expect(markup).toContain('href="/posts/greetings/#greetings"');
    expect(markup).not.toContain('href="/posts/hello-world/');
  }, coldStartMilliseconds);

  it('puts the override in the graph, its edges, the backlinks, the tag listing and the image routes', async () => {
    const site = getSite();

    expect(site.graph.nodes).toContainEqual(expect.objectContaining({ id: 'post:greetings', url: '/posts/greetings/' }));
    expect(site.graph.edges).toContainEqual({ from: 'post:pointer', kind: 'link', to: 'post:greetings' });
    expect(site.graph.nodes.map((node) => node.url)).not.toContain('/posts/hello-world/');
    expect(site.graph.nodes.map((node) => node.url)).not.toContain('/posts/warm-welcome/');
    expect(site.backlinks.get('/posts/greetings/')?.map((doc) => doc.url)).toEqual(['/posts/pointer/']);
    expect(site.tags.get('notes')?.map((doc) => doc.url)).toContain('/posts/greetings/');
    const cards = ogCards(site);

    expect(cards.has('/posts/greetings/')).toBe(true);
    expect(cards.has('/posts/hello-world/')).toBe(false);
    expect(cards.has('/posts/salutations/')).toBe(false);
    expect(cards.has('/posts/warm-welcome/')).toBe(false);
    expect(await pageMarkup('/tags/notes/')).toContain('href="/posts/greetings/"');
  }, coldStartMilliseconds);
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The first page import loads the renderer, highlighter and citation engines. */
const coldStartMilliseconds = 60_000;
const marker = 'zz-draft-marker';

const refYear = 2023;
const files: Readonly<Record<string, string>> = {
  'data/references.json': `${JSON.stringify([{ URL: `https://${marker}.example.com/`, id: 'draft-marker', issued: { 'date-parts': [[refYear]] }, title: 'Draft Marker', type: 'webpage' }])}\n`,
  'pages/about.md': '---\ntitle: About\npublished: true\n---\n# About\n',
  'posts/2024-05-01-draft.md': `---\ntitle: ${marker} title\ntags: [${marker}-topic, ${marker}-tag]\n---\n${marker} body [x](https://${marker}.example.com/)\n`,
  'posts/2024-05-02-live.md': '---\ntitle: Live\npublished: true\n---\nSee [the draft](2024-05-01-draft.md) and [one not written](2024-04-01-earlier.md).\n',
};

const root = mkdtempSync(join(tmpdir(), 'publication-'));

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

describe('publication', () => {
  it('renders a draft and a never-written target as the same ghost page apart from the slug', async () => {
    const draft = await pageMarkup('/posts/draft/');
    const missing = await pageMarkup('/posts/earlier/');
    expect(draft.replaceAll('draft', 'SLUG')).toBe(missing.replaceAll('earlier', 'SLUG'));
    expect(draft).not.toContain(marker);
  }, coldStartMilliseconds);

  it('keeps every draft word out of every page and the graph', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const { getSite } = await import('../src/lib/site');
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);
    const pages = await Promise.all(urls.map(pageMarkup));
    expect(pages.join('\n')).not.toContain(marker);
    expect(JSON.stringify(getSite().graph)).not.toContain(marker);
    expect(urls).toContain('/posts/draft/');
    expect(urls).not.toContain(`/topics/${marker}-topic/`);
  }, coldStartMilliseconds);
});

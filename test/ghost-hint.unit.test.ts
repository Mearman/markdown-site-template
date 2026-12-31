import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The first page import loads the renderer, highlighter and citation engines. */
const coldStartMilliseconds = 60_000;
const draftMarker = 'zz-draft-marker';
const unlistedMarker = 'zz-unlisted-marker';

const files: Readonly<Record<string, string>> = {
  'posts/2024-04-01-hello-world.md': '---\ntitle: Hello, world\npublished: true\n---\nbody\n',
  'posts/2024-04-02-quiet-draft.md': `---\ntitle: ${draftMarker} title\n---\nbody\n`,
  'posts/2024-04-04-unlisted-target.md': `---\ntitle: ${unlistedMarker} title\npublished: unlisted\n---\nbody\n`,
  'posts/2024-05-01-live.md':
    '---\ntitle: Live\npublished: true\n---\nTypo [one](2024-04-01-hello-wrld.md), draft typo [two](2024-04-02-quiet-draf.md), intentional [three](2024-04-03-nothing-near.md), unlisted typo [four](2024-04-04-unlisted-targt.md).\n',
};

const root = mkdtempSync(join(tmpdir(), 'ghost-hint-'));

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

describe('ghost page typo hint', () => {
  it('links the nearest published page from the ghost of a near-miss target', async () => {
    const markup = await pageMarkup('/posts/hello-wrld/');

    expect(markup).toContain('Did you mean');
    expect(markup).toContain('href="/posts/hello-world/"');
    expect(markup).toContain('Hello, world');
  }, coldStartMilliseconds);

  it('shows nothing for an intentional ghost or a near miss of a draft or unlisted post, and never names them', async () => {
    const intentional = await pageMarkup('/posts/nothing-near/');
    const nearDraft = await pageMarkup('/posts/quiet-draf/');
    const nearUnlisted = await pageMarkup('/posts/unlisted-targt/');

    expect(intentional).not.toContain('Did you mean');
    expect(nearDraft).not.toContain('Did you mean');
    expect(nearDraft).not.toContain(draftMarker);
    expect(nearUnlisted).not.toContain('Did you mean');
    expect(nearUnlisted).not.toContain(unlistedMarker);
    const unslugged = (markup: string, slug: string): string => markup.replaceAll(slug, 'SLUG').replaceAll(slug.replaceAll('-', ' '), 'SLUG');
    expect(unslugged(nearDraft, 'quiet-draf')).toBe(unslugged(intentional, 'nothing-near'));
    expect(unslugged(nearUnlisted, 'unlisted-targt')).toBe(unslugged(intentional, 'nothing-near'));
  }, coldStartMilliseconds);
});

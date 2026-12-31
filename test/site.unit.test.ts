import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/* The first page import loads the renderer, highlighter and citation engines. */
const coldStartMilliseconds = 60_000;
const knuthYear = 1984;
const numberedEquations = 3;

const references = JSON.stringify([{ author: [{ family: 'Knuth', given: 'Donald E.' }], id: 'knuth1984', issued: { 'date-parts': [[knuthYear]] }, title: 'Literate programming', type: 'article-journal' }]);

const citedDocument = '---\ntitle: Cited\npublished: true\ntags: [notes/reading]\n---\nTheory matters.[^naur] Again.[^naur]\n\n[^naur]: P. Naur, "Programming as theory building," *Microprocess. Microprogram.*, vol. 15, no. 5, pp. 253-261, 1985.\n';

const files: Readonly<Record<string, string>> = {
  'pages/about.md': '---\ntitle: About\npublished: true\n---\n# About\n',
  'data/references.json': references,
  'topics/ai/ml/transformers.md': '---\ntitle: Transformers\ndescription: Attention-based models.\npublished: true\n---\n# Transformers\n\nAttention-based models.\n',
  'topics/ai/vision.md': '---\ntitle: Vision\ndescription: Seeing machines.\npublished: true\n---\n# Vision\n\nSeeing machines.\n',
  'posts/2024-05-01-attention.md': [
    '---',
    'title: Attention',
    'published: true',
    'tags: [ai/ml/transformers, notes/reading]',
    '---',
    'As argued earlier,[^knuth1984] inline $a^2 + b^2 = c^2$ holds.',
    '',
    '$$',
    '\\int_0^1 x\\,dx = \\tfrac12 \\tag{1}',
    '$$',
    '',
    '$$',
    '\\begin{align} a &= b \\tag{2} \\\\ c &= d \\tag{3} \\end{align}',
    '$$',
    '',
  ].join('\n'),
  'posts/2024-05-03-sections.md': '---\ntitle: Sections\npublished: true\ntags: [notes/reading]\n---\n# Sections\n\n## First\n\nText.\n\n### Inside first\n\nText.\n\n## Second\n\nText.\n',
  'posts/2024-05-04-pointer.md': '---\ntitle: Pointer\npublished: true\ntags: [notes/reading]\n---\nSee [the sections post](2024-05-03-sections.md).\n',
  'posts/2024-05-05-draft-pointer.md': '---\ntitle: SECRET pointer\ntags: [notes/reading]\n---\nSee [the sections post](2024-05-03-sections.md) and [vision](2024-05-02-vision.md).\n',
  'posts/2024-05-06-drawn.md': '---\ntitle: Drawn\npublished: true\ntags: [notes/reading]\n---\nBefore.\n\n```mermaid\nflowchart LR\n  accTitle: Two steps\n  A[Write] --> B[Check]\n```\n\nAfter.\n',
  'topics/software-engineering.md': '---\ntitle: Software engineering\ndescription: How software is built.\npublished: true\n---\n\n# Software engineering\n\nHow software is built.\n',
  'posts/2024-05-08-practice.md': '---\ntitle: Practice\npublished: true\ntags: [software-engineering]\n---\nBody.\n',
  'pages/cited.md': citedDocument,
  'posts/2024-05-07-cited.md': citedDocument,
  'posts/2024-05-02-vision.md': '---\ntitle: Vision post\npublished: true\ntags: [ai/vision]\n---\nBody.\n',
};

const root = mkdtempSync(join(tmpdir(), 'site-fixture-'));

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

describe('citations and maths end to end', () => {
  it('renders a bibliography-declared citation in the article References section without exposing a /references/ page', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);
    expect(urls).not.toContain('/references/');
    const post = await pageMarkup('/posts/attention/');
    expect(post).toContain('data-footnotes');
    expect(post).toContain('Knuth');
    expect(post).toContain('Literate programming');
  }, coldStartMilliseconds);

  it('renders inline, display and numbered equations with no error nodes', async () => {
    const post = await pageMarkup('/posts/attention/');
    expect(post).toContain('class="katex"');
    expect(post).toContain('katex-display');
    for (const label of ['\\tag{1}', '\\tag{2}', '\\tag{3}']) {
      expect(post).toContain(label);
    }
    expect(post.match(/class="katex-tag"/g)?.length).toBeGreaterThanOrEqual(numberedEquations - 1);
    expect(post).not.toContain('katex-error');
  }, coldStartMilliseconds);
});

describe('diagrams', () => {
  it('draws a mermaid fence as an inline figure with no script, and leaves no fence behind', async () => {
    const post = await pageMarkup('/posts/drawn/');
    expect(post).toMatch(/<figure class="diagram" id="diagram-\d+">/);
    expect(post).toContain('<svg');
    expect(post).toContain('Two steps');
    expect(post).not.toContain('language-mermaid');
    expect(post).not.toMatch(/<script/);
  }, coldStartMilliseconds);
});

describe('page titles', () => {
  it('shows a topic page title once, even when the page body repeats it in another case', async () => {
    const page = await pageMarkup('/topics/software-engineering/');
    expect(page.match(/<h1/g) ?? []).toHaveLength(1);
    expect(page).toContain('Software Engineering');
  }, coldStartMilliseconds);

  it('makes every page title a link to its own address', async () => {
    expect(await pageMarkup('/topics/software-engineering/')).toMatch(/<h1[^>]*><a[^>]*href="\/topics\/software-engineering\/"/);
    expect(await pageMarkup('/posts/practice/')).toMatch(/<h1[^>]*><a[^>]*href="\/posts\/practice\/"/);
    expect(await pageMarkup('/posts/')).toMatch(/<h1[^>]*><a[^>]*href="\/posts\/"/);
    expect(await pageMarkup('/tags/notes/')).toMatch(/<h1[^>]*><a[^>]*href="\/tags\/notes\/"/);
  }, coldStartMilliseconds);
});

describe('IEEE citations', () => {
  it.each(['/posts/cited/', '/pages/cited/'])('links repeated citations to a visible References list and back on %s', async (url) => {
    const post = await pageMarkup(url);
    expect(post).toMatch(/<h2[^>]*>(?:<a[^>]*>)?References/);
    expect(post).not.toContain('sr-only');
    expect(post).toContain('data-footnote-ref');
    for (const target of ['user-content-fn-naur', 'user-content-fnref-naur', 'user-content-fnref-naur-2']) {
      expect(post).toContain(`id="${target}"`);
      expect(post).toContain(`href="#${target}"`);
    }
    expect(post).not.toContain('user-content-user-content');
  }, coldStartMilliseconds);

  it.each(['posts/2024-01-01-bad.md', 'pages/bad.md'])('rejects a malformed citation in %s', async (path) => {
    const { renderBody } = await import('../src/lib/render');
    const { buildModel } = await import('../src/lib/model');
    const model = buildModel({ files: new Map(), repos: [] });
    await expect(renderBody({ body: 'Claim.[^x]\n\n[^x]: Somebody, something.\n', model, path })).rejects.toThrow(/\[\^x\] has no year/);
  }, coldStartMilliseconds);
});

describe('heading names in the progress indicator', () => {
  it('has no outline dropdown under the title, on a post with or without headings', async () => {
    const posts = await Promise.all(['/posts/sections/', '/posts/vision/'].map(async (url) => pageMarkup(url)));
    for (const post of posts) {
      expect(post).not.toContain('data-heading-outline');
      expect(post).not.toContain('Start of post');
    }
  }, coldStartMilliseconds);

  it('carries every heading name in the minimap and in the narrow-window list, as links to the heading', async () => {
    const post = await pageMarkup('/posts/sections/');
    for (const [id, label] of [['first', 'First'], ['inside-first', 'Inside first'], ['second', 'Second']]) {
      /* The list's link wraps its label in elements of its own, so the label is looked for anywhere before the link closes. */
      expect(post).toMatch(new RegExp(`<a[^>]*data-progress-name="${String(id)}"[^>]*href="#${String(id)}"[^>]*>(?:(?!</a>).)*>${String(label)}<`));
      expect((post.match(new RegExp(`data-progress-name="${String(id)}"`, 'g')) ?? []).length).toBe(1);
      expect(post).toMatch(new RegExp(`<a aria-label="${String(label)}"[^>]*href="#at:${String(id)}"`));
    }
    expect(post).not.toContain('data-label=');
  }, coldStartMilliseconds);
});

describe('mobile progress', () => {
  it('has a horizontal progress bar for narrow windows with a tick for each heading', async () => {
    const post = await pageMarkup('/posts/sections/');
    const bar = post.slice(post.indexOf('data-progress-mobile'));
    expect(post).toContain('data-progress-mobile');
    expect(bar.indexOf('data-progress-tick="first"')).toBeGreaterThan(-1);
    expect(bar.indexOf('data-progress-tick="second"')).toBeGreaterThan(bar.indexOf('data-progress-tick="first"'));
    expect(bar).toMatch(/data-progress-tick="first"[^>]*style="left:/);
    expect(post.indexOf('data-progress-mobile')).toBeLessThan(post.indexOf('<h1'));
  }, coldStartMilliseconds);
});

describe('backlinks', () => {
  it('shows the published articles that link to a post, and never a draft', async () => {
    const sections = await pageMarkup('/posts/sections/');
    expect(sections).toContain('data-backlinks');
    expect(sections).toContain('Linked from');
    expect(sections).toContain('Pointer');
    expect(sections).not.toContain('SECRET pointer');
  }, coldStartMilliseconds);

  it('gives the backlinks heading an id and a link to itself, like every other heading in the article', async () => {
    const sections = await pageMarkup('/posts/sections/');
    const article = sections.slice(sections.indexOf('<article'), sections.indexOf('</article>'));
    const headings = [...article.matchAll(/<h[2-4]\b[^>]*>[\s\S]*?<\/h[2-4]>/g)].map((match) => match[0]);
    expect(headings.length).toBeGreaterThan(0);
    for (const heading of headings) {
      const id = /\bid="([^"]+)"/.exec(heading)?.[1];
      expect(id, heading).toBeDefined();
      expect(heading, heading).toContain(`href="#${String(id)}"`);
    }
  }, coldStartMilliseconds);

  it('has no backlinks section on a post only a draft links to', async () => {
    expect(await pageMarkup('/posts/vision/')).not.toContain('data-backlinks');
  }, coldStartMilliseconds);
});

describe('the local graph panel', () => {
  const panelOf = (markup: string): string => /<figure[^>]*data-local-graph[\s\S]*?<\/figure>/.exec(markup)?.[0] ?? '';

  it('draws a linked post with its neighbours as links, itself marked, and kept out of the search index', async () => {
    const panel = panelOf(await pageMarkup('/posts/sections/'));
    expect(panel).toContain('data-pagefind-ignore');
    expect(panel).toContain('href="/posts/pointer/"');
    expect(panel).toContain('href="/tags/notes/reading/"');
    expect(panel).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/posts\/sections\/"/);
    expect(panel).toMatch(/<path\b[^>]*data-from=/);
  }, coldStartMilliseconds);

  it('draws at the size it was laid out at inside a scrolling box, so a crowded neighbourhood keeps readable labels', async () => {
    const panel = panelOf(await pageMarkup('/posts/sections/'));
    const svg = /<svg[^>]*>/.exec(panel)?.[0] ?? '';
    const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    expect(svg).toContain(`width="${String(box?.[1])}"`);
    expect(svg).toContain(`height="${String(box?.[2])}"`);
  }, coldStartMilliseconds);

  it('never draws a draft that links to the post, by name or as a node', async () => {
    const panel = panelOf(await pageMarkup('/posts/sections/'));
    expect(panel).not.toContain('SECRET');
    expect(panel).not.toContain('draft-pointer');
  }, coldStartMilliseconds);

  it('has no panel on a page with no neighbours', async () => {
    expect(await pageMarkup('/pages/about/')).not.toContain('data-local-graph');
  }, coldStartMilliseconds);
});

describe('section headings', () => {
  it('gives every heading a link to itself, with the title it sticks beneath marked', async () => {
    const post = await pageMarkup('/posts/sections/');
    expect(post).toContain('data-sticky-title');
    for (const id of ['first', 'inside-first', 'second']) {
      expect(post).toMatch(new RegExp(`<h[23] id="${id}"><a href="#${id}">`));
    }
  }, coldStartMilliseconds);

  it('renders the minimap and narrow-window ticks without the legacy left rail', async () => {
    const post = await pageMarkup('/posts/sections/');
    expect(post).toContain('data-css-minimap');
    expect(post.indexOf('data-css-minimap')).toBeGreaterThan(post.indexOf('<article'));
    expect(post.indexOf('data-css-minimap')).toBeLessThan(post.indexOf('<h1'));
    expect(post).not.toContain('data-progress-rail');
    expect(post).not.toContain('data-progress-marker');
    const ticks = ['first', 'inside-first', 'second'];
    for (const id of ticks) {
      expect(post).toContain(`data-progress-tick="${id}"`);
    }
    /* Only the narrow-window bar carries separate tick markers now. */
    expect((post.match(/data-progress-tick=/g) ?? []).length).toBe(ticks.length);
  }, coldStartMilliseconds);

});

describe('tags and topics are one namespace', () => {
  it('lists a post under every ancestor: names with a page are topics, the rest are tags', async () => {
    const { generateStaticParams } = await import('../app/[[...slug]]/page');
    const urls = generateStaticParams().map((params) => `/${(params.slug ?? []).join('/')}/`);
    for (const url of ['/topics/ai/ml/transformers/', '/topics/ai/vision/', '/tags/ai/', '/tags/ai/ml/', '/tags/notes/', '/tags/notes/reading/']) {
      expect(urls).toContain(url);
    }
    expect(await pageMarkup('/topics/ai/vision/')).toContain('Vision post');
    expect(await pageMarkup('/topics/ai/vision/')).toContain('Seeing machines.');
    expect(await pageMarkup('/tags/ai/')).toContain('Attention');
    expect(await pageMarkup('/tags/ai/')).toContain('Vision post');
    expect(await pageMarkup('/tags/ai/ml/')).toContain('Attention');
    expect(await pageMarkup('/tags/ai/ml/')).not.toContain('Vision post');
    expect(await pageMarkup('/topics/ai/ml/transformers/')).toContain('Attention');
  }, coldStartMilliseconds);

  it('lists each name in exactly one space', async () => {
    const { getSite } = await import('../src/lib/site');
    const { tags, topics } = getSite();
    expect([...topics.keys()].sort((x, y) => x.localeCompare(y))).toEqual(['ai/ml/transformers', 'ai/vision', 'software-engineering']);
    expect([...tags.keys()].some((name) => topics.has(name))).toBe(false);
    expect([...tags.keys()].sort()).toEqual(['ai', 'ai/ml', 'notes', 'notes/reading']);
  }, coldStartMilliseconds);

  it('sends a name asked for in the other space to where it lists, with a refresh and a link', async () => {
    const vision = await pageMarkup('/tags/ai/vision/');
    expect(vision).toContain('http-equiv="refresh"');
    expect(vision).toContain('content="0;url=/topics/ai/vision/"');
    expect(vision).toMatch(/<a [^>]*href="\/topics\/ai\/vision\/"[^>]*>\/topics\/ai\/vision\/<\/a>/);
    expect(await pageMarkup('/topics/ai/ml/')).toContain('content="0;url=/tags/ai/ml/"');
    expect(await pageMarkup('/tags/ai/ml/')).not.toContain('http-equiv="refresh"');
    expect(await pageMarkup('/topics/ai/vision/')).not.toContain('http-equiv="refresh"');
  }, coldStartMilliseconds);

  it('draws a parent edge from each nested name to its parent, as a topic or a tag by its page', async () => {
    const { getSite } = await import('../src/lib/site');
    const parents = getSite()
      .graph.edges.filter((edge) => edge.kind === 'parent')
      .map((edge) => `${edge.from}>${edge.to}`)
      .sort();
    expect(parents).toEqual(['tag:ai/ml>tag:ai', 'tag:notes/reading>tag:notes', 'topic:ai/ml/transformers>tag:ai/ml', 'topic:ai/vision>tag:ai']);
    const graphRoute = await import('../app/graph.json/route');
    const body = JSON.stringify(await graphRoute.GET().json());
    expect(body).toContain('"kind":"parent"');
  }, coldStartMilliseconds);
});

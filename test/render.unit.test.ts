import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { buildBibliography } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import { renderBody } from '../src/lib/render';

const model = buildModel({
  files: new Map([['pages/about.md', '---\ntitle: About\npublished: true\n---\n# About\n']]),
  repos: [],
});

async function html(body: string): Promise<string> {
  return renderBody({ body, model, path: 'posts/2024-05-01-a.md' });
}

describe('renderBody', () => {
  it.each(['posts/2024-05-01-a.md', 'pages/about.md'])('ends each sticky heading at the next section in %s', async (path) => {
    const body = 'Intro.\n\n## A heading long enough to wrap over two lines\n\nFirst.\n\n### Short\n\n#### Detail\n\nLast.[^a]\n\n[^a]: A. Author, *A source*, 2020.';
    const out = await renderBody({ body, model, path });
    const sections = [...out.matchAll(/<div data-heading-section=""[^>]*>([\s\S]*?)<\/div>/g)].map((match) => match[1]?.trim());
    expect(out.startsWith('<p>Intro.</p>')).toBe(true);
    expect(sections).toEqual([
      expect.stringMatching(/^<h2\b.*<\/h2>\s*<p>First\.<\/p>$/),
      '<h3 id="short"><a href="#short">Short</a></h3>',
      expect.stringMatching(/^<h4\b.*<\/h4>\s*<p>Last\..*<\/p>$/),
    ]);
    expect(out).toMatch(/<\/div>\s*<section data-footnotes=/);
    expect(out).toContain('<div data-heading-section="" id="at:short">');
    expect(out).toMatch(/<section data-footnotes=""[^>]* id="at:footnote-label">/);
  });

  it.each(['posts/2024-05-01-a.md', 'pages/about.md'])('serves repository-relative graphics from the public directory for %s', async (path) => {
    const out = await renderBody({ body: '![Signal path](../public/graphics/signal.svg)', model, path });
    expect(out).toContain('src="/graphics/signal.svg"');
    expect(out).toContain('alt="Signal path"');
    expect(out).not.toContain('<picture>');
  });

  it.each(['posts/2024-05-01-a.md', 'pages/about.md'])('offers a compact drawing with the same accessible description on %s', async (path) => {
    const root = mkdtempSync(join(tmpdir(), 'graphics-'));
    vi.stubEnv('SITE_ROOT', root);
    try {
      mkdirSync(join(root, 'public/graphics'), { recursive: true });
      writeFileSync(join(root, 'public/graphics/signal.narrow.svg'), '<svg/>');
      const body = '![Signal path](../public/graphics/signal.svg)\n\n![Remote](https://example.com/signal.svg)';
      const out = await renderBody({ body, model, path });
      expect(out).toContain('<picture><source media="(max-width: 32rem)" srcset="/graphics/signal.narrow.svg"><img src="/graphics/signal.svg" alt="Signal path"></picture>');
      expect(out).toContain('<p><img src="https://example.com/signal.svg" alt="Remote"></p>');
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('renders GFM tables, task lists, strikethrough, autolinks and footnotes', async () => {
    const out = await html('| a | b |\n|:-|-:|\n| 1 | 2 |\n\n- [x] done\n\n~~gone~~ https://example.com\n\nNote[^1]\n\n[^1]: A. Author, "A title," *A Venue*, 2020.\n');
    expect(out).toContain('<table>');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain('<del>gone</del>');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('footnote');
  });

  it('renders alerts and emoji shortcodes', async () => {
    const out = await html('> [!NOTE]\n> Careful\n\n:tada:\n');
    expect(out).toContain('markdown-alert');
    expect(out).toContain('\u{1F389}');
  });

  it('renders inline and display TeX as KaTeX and fails on invalid TeX', async () => {
    const out = await html('Inline $x^2$ and\n\n$$\n\\int_0^1 x\\,dx = \\tfrac12\n$$\n');
    expect(out).toContain('class="katex"');
    expect(out).toContain('katex-display');
    await expect(html('$\\undefinedcommandx$')).rejects.toThrow();
  });

  it('keeps safe raw HTML and strips scripts and handlers', async () => {
    const out = await html('<details><summary>S</summary>b</details>\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n');
    expect(out).toContain('<details>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('onerror');
  });

  it('gives headings github.com-style ids and rewrites content links to site URLs', async () => {
    const out = await html('## A Heading\n\n[about](../pages/about.md#about) [ghost](2024-04-01-earlier.md)\n');
    expect(out).toContain('id="a-heading"');
    expect(out).toContain('href="/pages/about/#about"');
    expect(out).toContain('href="/posts/earlier/"');
  });

  it('highlights fenced code and keeps its text byte for byte', async () => {
    const code = 'module(x) {\n\tcube(x);\n}\n';
    const out = await html('```openscad\n' + code + '```\n');
    expect(out).toContain('data-language="openscad"');
    expect(out.replaceAll(/<[^>]+>/g, '')).toContain('\tcube(x);');
  });

  it('expands a bibliography-only citation and reference link when rendering', async () => {
    const knuthYear = 1984;
    const bibliography = buildBibliography(
      parseReferences([{ URL: 'https://example.org/knuth', archive: 'https://web.archive.org/web/20240101000000id_/https://example.org/knuth', author: [{ family: 'Knuth', given: 'Donald E.' }], id: 'knuth1984', issued: { 'date-parts': [[knuthYear]] }, title: 'Literate programming', type: 'article-journal' }]),
      model,
    );
    const out = await renderBody({ bibliography, body: 'Read [the paper][knuth1984].[^knuth1984]\n', model, path: 'posts/2024-05-01-a.md', published: true });
    expect(out).toContain('href="https://example.org/knuth"');
    expect(out).toContain('data-footnotes');
    expect(out).toContain('Literate programming');
  });

  it('names the archive and capture day for a snapshot address written out in a reference', async () => {
    const original = 'https://example.org/a';
    const snapshot = `https://web.archive.org/web/20230415111914id_/${original}`;
    const out = await html(`Claim.[^a] See <${snapshot}>.\n\n[^a]: "Alpha," 2023. [Online]. Available: <${original}>. Archived: <${snapshot}>\n`);
    expect(out).toContain(`Archived: <a href="${snapshot}">Wayback Machine, Apr. 15, 2023</a>`);
    expect(out).toContain(`>${original}</a>`);
    /* Outside the references the address is the author's own text. */
    expect(out).toContain(`See <a href="${snapshot}">${snapshot}</a>`);
  });

  it('keeps the words of a labelled snapshot link in a reference', async () => {
    const out = await html('Claim.[^a]\n\n[^a]: "Alpha," 2023 ([snapshot](https://web.archive.org/web/20230415111914id_/https://example.org/a)). [Online]. Available: <https://example.org/a>.\n');
    expect(out).toContain('>snapshot</a>');
  });

  describe('chart directive', () => {
    const directive = '<!-- chart: rainfall.csv {"x": "month", "y": ["mm"], "kind": "bar", "title": "Rainfall"} -->\n![Figure 1: Rainfall](figures/rainfall.svg)\n*Figure 1. Rainfall.*\n\nAfter.\n';

    async function withCsv(csv: string | undefined, run: () => Promise<void>): Promise<void> {
      const root = mkdtempSync(join(tmpdir(), 'chart-'));
      mkdirSync(join(root, 'posts/2024-05-01-a'), { recursive: true });
      if (csv !== undefined) {
        writeFileSync(join(root, 'posts/2024-05-01-a/rainfall.csv'), csv);
      }
      process.env.SITE_ROOT = root;

      return run().finally(() => {
        delete process.env.SITE_ROOT;
        rmSync(root, { force: true, recursive: true });
      });
    }

    it('replaces the directive and its fallback with the drawn chart and its data table', async () => {
      await withCsv('month,mm\nJan,10\nFeb,20\n', async () => {
        const out = await html(directive);
        expect(out).toContain('<svg');
        expect(out).toContain('<title id="t">Rainfall</title>');
        expect(out).toContain('<table>');
        expect(out).not.toContain('chart-legend');
        expect(out).not.toContain('figures/rainfall.svg');
        expect(out).toContain('After.');
      });
    });

    it('fails loudly on a missing or malformed data file', async () => {
      await withCsv(undefined, async () => {
        await expect(html(directive)).rejects.toThrow(/ENOENT/);
      });
      await withCsv('month,mm\nJan,ten\n', async () => {
        await expect(html(directive)).rejects.toThrow(/not a number/);
      });
    });
  });

  describe('cast and model directives', () => {
    const cast = '{"version": 2, "width": 80, "height": 24}\n[0.1, "o", "hello\\r\\n"]\n[0.3, "o", "world\\r\\n"]\n';
    const square = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3\n';
    const castDirective = '<!-- cast: demo.cast {"title": "A demo"} -->\n[Recording: A demo](demo.cast)\n\nAfter.\n';
    const modelDirective = '<!-- model: part.obj {"title": "A part", "description": "A triangle."} -->\n[Model: A part](part.obj)\n\nAfter.\n';

    async function withAssets(files: Readonly<Record<string, string>>, run: () => Promise<void>): Promise<void> {
      const root = mkdtempSync(join(tmpdir(), 'widgets-'));
      mkdirSync(join(root, 'posts/2024-05-01-a'), { recursive: true });
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(root, 'posts/2024-05-01-a', name), text);
      }
      process.env.SITE_ROOT = root;

      return run().finally(() => {
        delete process.env.SITE_ROOT;
        rmSync(root, { force: true, recursive: true });
      });
    }

    it('replaces a cast directive and its fallback with the player figure, and emits the player script once', async () => {
      await withAssets({ 'demo.cast': cast }, async () => {
        const out = await html(`${castDirective}\n${castDirective}`);
        expect(out.match(/<figure class="cast">/g)).toHaveLength(2);
        expect(out).toContain('hello\nworld\n');
        expect(out).not.toContain('[Recording: A demo]');
        expect(out.match(/querySelectorAll\('figure\.cast'\)/g)).toHaveLength(1);
        /* The script runs when parsed and sees only figures above it, so it follows the last one. */
        expect(out.indexOf("querySelectorAll('figure.cast')")).toBeGreaterThan(out.lastIndexOf('<figure class="cast">'));
        expect(out).toContain('After.');
      });
    });

    it('replaces a model directive with the model figure and emits the viewer script once', async () => {
      await withAssets({ 'part.obj': square }, async () => {
        const out = await html(`${modelDirective}\n${modelDirective}`);
        expect(out.match(/<figure class="model">/g)).toHaveLength(2);
        expect(out).toContain('A triangle.');
        expect(out).not.toContain('posts/2024-05-01-a/part.obj');
        expect(out).not.toContain('github.com/octocat/my-site/blob/');
        expect(out).not.toContain('[Model: A part]');
        expect(out.match(/querySelectorAll\('figure\.model'\)/g)).toHaveLength(1);
        expect(out.indexOf("querySelectorAll('figure.model')")).toBeGreaterThan(out.lastIndexOf('<figure class="model">'));
      });
    });

    it('fails loudly on a missing file, bad content, a missing option or an unknown extension', async () => {
      await withAssets({}, async () => {
        await expect(html(castDirective)).rejects.toThrow(/ENOENT/);
      });
      await withAssets({ 'demo.cast': 'nonsense' }, async () => {
        await expect(html(castDirective)).rejects.toThrow(/header/);
      });
      await withAssets({ 'part.obj': 'v 0 0 0\n' }, async () => {
        await expect(html(modelDirective)).rejects.toThrow(/no faces/);
        await expect(html('<!-- model: part.obj {"title": "A part"} -->\n')).rejects.toThrow();
        await expect(html('<!-- model: part.glb {"title": "A part", "description": "x"} -->\n')).rejects.toThrow(/\.obj or \.stl/);
      });
    });
  });

  it('drops a leading heading that repeats the page title and keeps one that does not', async () => {
    const repeated = await renderBody({ body: '# About\n\nText.\n', model, path: 'pages/about.md', title: 'About' });
    expect(repeated).not.toContain('<h1');
    expect(repeated).toContain('Text.');
    const different = await renderBody({ body: '# Overview\n\nText.\n', model, path: 'pages/about.md', title: 'About' });
    expect(different).toContain('Overview');
  });

  it('fails the build on a raster image without alt text and renders one that has it', async () => {
    await expect(html('![](cable.jpg)\n')).rejects.toThrow(/no alt text/);
    await expect(html('![A cable](cable.jpg)\n')).resolves.toContain('<img');
  });

  it('embeds a Google Photos link from the shared page, fetching each link once, and fails when the page lists no picture', async () => {
    const shared = 'https://photos.app.goo.gl/AbCdEf123';
    const page = '<script>[["https://lh3.googleusercontent.com/pw/AP1Gcz-abc",920,787,null]]</script>';
    const pages = vi.fn(async (link: string) => await Promise.resolve(new Response(link === shared ? page : '<html>Sign in</html>')));
    vi.stubGlobal('fetch', pages);
    try {
      const out = await html(`![A remote](${shared})\n`);
      expect(out).toContain('src="https://lh3.googleusercontent.com/pw/AP1Gcz-abc=w920"');
      expect(out).toContain('srcset="');
      expect(out).toContain('width="920"');
      expect(out).toContain('height="787"');
      expect(out).not.toContain('photos.app.goo.gl');
      await html(`![A remote](${shared})\n`);
      expect(pages).toHaveBeenCalledTimes(1);
      await expect(html('![A remote](https://photos.app.goo.gl/Unshared999)\n')).rejects.toThrow(/no picture found at https:\/\/photos\.app\.goo\.gl\/Unshared999/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('Google Drive video', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';

    it('turns a paragraph holding only a Drive file link into a player and keeps inline links as links', async () => {
      const out = await html(`[A demo](https://drive.google.com/file/d/${id}/view)\n\n[B demo](https://drive.google.com/open?id=${id})\n\nSee [it](https://drive.google.com/file/d/${id}/view) here.\n`);
      expect(out.match(/<iframe/g)).toHaveLength(2);
      expect(out).toContain(`src="https://drive.google.com/file/d/${id}/preview"`);
      expect(out).toContain('title="A demo"');
      expect(out).toContain('See <a href="https://drive.google.com/file/d/');
    });

    it('does not turn a document or folder link into a player', async () => {
      const out = await html(`[Doc](https://docs.google.com/document/d/${id}/edit)\n\n[Folder](https://drive.google.com/drive/folders/${id})\n`);
      expect(out).not.toContain('<iframe');
      expect(out).toContain('Folder</a>');
    });
  });
});

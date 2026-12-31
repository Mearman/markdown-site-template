import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildModel } from '../../src/lib/model';
import { renderBody } from '../../src/lib/render';

/* The fixtures live under test/fixtures, which the site never publishes: the sample page is rendered through the same pipeline the build uses, against the built stylesheet. */
const root = process.cwd();
const model = buildModel({ files: new Map(), repos: [] });
const body = [
  '<!-- cast: demo.cast {"title": "A sample session"} -->',
  '[Recording: A sample session](demo.cast)',
  '',
  '<!-- model: tetrahedron.obj {"title": "A tetrahedron", "description": "Four triangles meeting at a point."} -->',
  '[Model: A tetrahedron](tetrahedron.obj)',
  '',
].join('\n');

const css = join(root, 'out', '_next', 'static', 'css');
const rules = readdirSync(css)
  .filter((name) => name.endsWith('.css'))
  .map((name) => readFileSync(join(css, name), 'utf8'))
  .join('\n');

describe('cast and 3D model widgets in the built output', () => {
  it('render a sample page with the player and the viewer figures and no fallback links', async () => {
    const html = await renderBody({ body, model, path: 'test/fixtures/widgets/sample.md' });
    expect(html).toMatch(/<figure class="cast"><pre class="cast-screen" role="region" tabindex="0" aria-labelledby="(cast-\d+)">\$ echo hello\nhello\n<\/pre>/);
    expect(html).toMatch(/<figcaption id="cast-\d+">A sample session<\/figcaption>/);
    expect(html).toContain('<script type="application/json" class="cast-timeline">');
    expect(html).toMatch(/<figure class="model"><figcaption>A tetrahedron<\/figcaption><p class="model-description">Four triangles meeting at a point\.<\/p>/);
    expect(html).not.toContain('github.com/octocat/my-site');
    expect(html).not.toContain('[Recording:');
    expect(html).not.toContain('[Model:');
  });

  it('ship the player and viewer styling with the page theme and reduced motion honoured', () => {
    expect(rules).toMatch(/figure\.cast>\.cast-screen\{[^}]*white-space:pre/);
    expect(rules).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*figure\.cast>\.cast-controls\s*\{\s*display:\s*none/);
    expect(rules).toMatch(/figure\.model>\.model-canvas\{[^}]*aspect-ratio:\s*4\s*\/\s*3/);
  });
});

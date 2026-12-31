import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const out = join(process.cwd(), 'out');
const posts = readdirSync(join(out, 'posts')).filter((name) => !/^\d+$/.test(name) && existsSync(join(out, 'posts', name, 'index.html')));
const figures = posts.flatMap((name) => [...readFileSync(join(out, 'posts', name, 'index.html'), 'utf8').matchAll(/<figure class="diagram"[^>]*>[\s\S]*?<\/figure>/g)].map(([figure]) => ({ figure, name })));

/** The article column on a 390px-wide phone, in CSS pixels. */
const phoneColumn = 262;
/** The smallest rendered text size accepted as legible, in CSS pixels. */
const legible = 10;

describe('diagrams in the built output', () => {
  it('are found', () => {
    expect(figures.length).toBeGreaterThan(0);
  });

  it('scale every drawing to the column instead of scrolling', () => {
    for (const { figure, name } of figures) {
      expect(figure, name).not.toContain('overflow-x');
      const tags = [...figure.matchAll(/<svg [^>]*>/g)].map(([tag]) => tag);
      expect(tags.length, name).toBeGreaterThan(0);
      for (const tag of tags) {
        expect(tag, name).toMatch(/viewBox="0 0 [\d.]+ [\d.]+"/);
        expect(tag, name).toMatch(/style="[^"]*max-width:100%[^"]*height:auto/);
        expect(tag, name).not.toContain('min-width');
      }
    }
  });

  it('show text of a legible size in the phone column, switching to the narrow drawing by a container query where there are two', () => {
    for (const { figure, name } of figures) {
      const drawings = [...figure.matchAll(/<svg [^>]*>[\s\S]*?<\/svg>/g)].map(([svg]) => svg);
      const shown = drawings.find((svg) => svg.includes('class="diagram-narrow"')) ?? drawings[0] ?? '';
      const width = Number(/viewBox="0 0 ([\d.]+) /.exec(shown)?.[1]);
      const smallest = Math.min(...[...shown.matchAll(/font-size="([\d.]+)"/g)].map((match) => Number(match[1])));
      expect(smallest * Math.min(1, phoneColumn / width), name).toBeGreaterThanOrEqual(legible);
      if (drawings.length > 1) {
        expect(figure, name).toMatch(/@container \(max-width:[\d.]+px\)\{#[\w-]+>\.diagram-wide\{display:none\}\}/);
      }
    }
  });
});

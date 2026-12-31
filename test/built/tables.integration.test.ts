import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const out = join(process.cwd(), 'out');
const css = readdirSync(join(out, '_next', 'static', 'css'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(join(out, '_next', 'static', 'css', file), 'utf8'))
  .join('\n');

describe('tables in an article, in the built output', () => {
  it('scroll sideways inside the column instead of widening the page, as github.com draws them', () => {
    const rule = /article table\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/display:block/);
    expect(rule).toMatch(/max-width:100%/);
    expect(rule).toMatch(/overflow-x:auto/);
  });
});

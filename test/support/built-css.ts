import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { rootFontSize } from '../../src/lib/pinned-title';

/** The built site's directory. */
export const out = join(process.cwd(), 'out');

/** Pixels in a rem at the browser's default font size, which the site does not change. */
export const remPixels = rootFontSize;

/**
 * Every stylesheet of the built site, joined.
 * @returns The minified CSS the build wrote under `_next/static/css`.
 */
export function builtCss(): string {
  const directory = join(out, '_next', 'static', 'css');

  return readdirSync(directory)
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(join(directory, file), 'utf8'))
    .join('\n');
}

/**
 * The bodies of every `@media` block for a query, as the minifier wrote them, with nested braces matched.
 * @param css - The CSS to search.
 * @param query - The media query as the source writes it.
 * @returns The text inside each matching block.
 */
export function mediaBlocks(css: string, query: string): readonly string[] {
  const opener = `@media ${query.replaceAll(': ', ':')}{`;
  const blocks: string[] = [];
  let from = css.indexOf(opener);
  while (from !== -1) {
    let depth = 1;
    let index = from + opener.length;
    while (depth > 0 && index < css.length) {
      const character = css[index];
      depth += character === '{' ? 1 : character === '}' ? -1 : 0;
      index += 1;
    }
    blocks.push(css.slice(from + opener.length, index - 1));
    from = css.indexOf(opener, index);
  }

  return blocks;
}

/**
 * The declarations of the rules in some CSS whose selector list includes the selector given; the minifier merges rules with the same declarations into one list.
 * @param source - The CSS to search.
 * @param selector - The selector, as the minifier wrote it.
 * @returns The declarations of each such rule, joined.
 */
export function declarations(source: string, selector: string): string {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => (match[1] ?? '').split(',').some((part) => part.trim() === selector))
    .map((match) => match[2])
    .join(';');
}

/**
 * One property's value in a run of declarations.
 * @param block - Declarations separated by semicolons.
 * @param name - The property.
 * @returns Its value, or `undefined` when the declarations do not set it.
 */
export function property(block: string, name: string): string | undefined {
  return new RegExp(`(?:^|;)${name}:([^;]+)`).exec(block)?.[1];
}

/**
 * A CSS length in pixels, for the absolute units and the one-term `calc` of a length less a length that the stylesheets use.
 * @param value - The length.
 * @returns The length in pixels.
 */
export function pixels(value: string): number {
  const calc = /^calc\((.+) - (.+)\)$/.exec(value);
  if (calc !== null) {
    return pixels(calc[1] ?? '') - pixels(calc[2] ?? '');
  }
  const unit = /^(-?[\d.]+)(px|rem)?$/.exec(value);
  if (unit === null) {
    throw new Error(`not a length this test reads: ${value}`);
  }

  return Number(unit[1]) * (unit[2] === 'rem' ? remPixels : 1);
}

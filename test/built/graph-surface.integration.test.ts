import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { builtCss, declarations, out, property } from '../support/built-css';

const html = readFileSync(join(out, 'graph', 'index.html'), 'utf8');
const surfaceClass = /<svg[^>]*aria-label="Map of the site[^>]*\sclass="([^"\s]+)/.exec(html)?.[1];
const surface = declarations(builtCss(), `.${surfaceClass ?? ''}`);
const offset = 'var(--app-shell-navbar-offset)';

/* The app shell's variables as Mantine server-renders them into the page: one block for every width, then one for each media query. */
const shellStyle = /<style data-mantine-styles="inline">([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';

/**
 * The value an app shell variable takes in the shell's own style, at every width or under one media query.
 * @param name - The variable.
 * @param media - The media query's condition as Mantine writes it, or `undefined` for the rules outside any query.
 * @returns The value, or `undefined` when that block does not set it.
 */
function shellVariable(name: string, media: string | undefined): string | undefined {
  const block = media === undefined ? shellStyle.replaceAll(/@media[^{]*\{[^{}]*\{[^{}]*\}\}/g, '') : (shellStyle.split(`@media${media}{`)[1] ?? '');

  return new RegExp(`${name}:([^;}]+)`).exec(block)?.[1]?.trim();
}

describe('the graph surface beside the navbar, in the built output', () => {
  it('starts the drawing where the navbar ends, so the navbar covers none of it', () => {
    expect(surfaceClass).toBeDefined();
    expect(property(surface, 'position')).toBe('fixed');
    expect(property(surface, 'left')).toBe(offset);
    expect(property(surface, 'right')).toBe('0');
  });

  it('sizes the drawing to the window less the navbar, since a fixed SVG takes its width from its width and not from its offsets', () => {
    expect(property(surface, 'width')).toBe(`calc(100% - ${offset})`);
  });

  it('takes the navbar width as its offset wherever the navbar shows, and none where the navbar is hidden', () => {
    const hiddenBelow = /@media \(max-width: ([\d.]+em)\) \{\.mantine-visible-from-sm \{display: none !important;\}\}/.exec(html)?.[1];
    expect(html).toMatch(/<nav[^>]*class="[^"]*mantine-visible-from-sm[^"]*"[^>]*data-site-navbar=""/);
    expect(hiddenBelow).toBeDefined();
    expect(shellVariable('--app-shell-navbar-offset', undefined)).toBe(shellVariable('--app-shell-navbar-width', undefined));
    expect(shellVariable('--app-shell-navbar-offset', `(max-width: ${hiddenBelow ?? ''})`)).toBe('0px');
  });
});

describe('selection on the graph, in the built output', () => {
  const css = builtCss();

  it('dims every node and edge a selection does not relate, and only while something is selected', () => {
    const dimming = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) => new RegExp(`\\.${surfaceClass ?? ''}\\[data-selection\\] \\[data-related="?false"?\\]`).test(rule[1] ?? ''));

    expect(dimming.map((rule) => rule[2])).toEqual([expect.stringMatching(/opacity:0?\.\d+/)]);
  });

  it('serves every node as a link to its page before scripts run, so the map works with scripts off', () => {
    const nodes = [...html.matchAll(/<(a|g)\b[^>]*data-node="[^"]*"/g)];

    expect(nodes.length).toBeGreaterThan(0);
    expect(nodes.filter((node) => node[1] !== 'a')).toEqual([]);
  });
});

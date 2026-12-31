import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { getSite } from '../../src/lib/site';

const out = join(process.cwd(), 'out');
const css = readdirSync(join(out, '_next', 'static', 'css'))
  .filter((file) => file.endsWith('.css'))
  .map((file) => readFileSync(join(out, '_next', 'static', 'css', file), 'utf8'))
  .join('\n');

function built(url: string): string {
  return readFileSync(join(out, url, 'index.html'), 'utf8');
}

/* The navbar beside the page, which is the one sidebar that opens itself; the narrow-window row's panel opens over the page and stays closed. */
function navbar(html: string): string {
  const match = /<nav[^>]*data-site-navbar[^>]*>[\s\S]*?<\/nav>/.exec(html);
  if (match === null) {
    throw new Error('no site navbar in the page');
  }

  return match[0];
}

function toggle(aside: string, kind: string): string {
  const at = aside.indexOf(`data-split-toggle="${kind}"`);
  const tag = /<button[^>]*>/.exec(aside.slice(aside.lastIndexOf('<button', at)))?.[0];
  if (at === -1 || tag === undefined) {
    throw new Error(`no ${kind} toggle in the navbar`);
  }

  return tag;
}

/* From the panel's own element to the start of the next section, so the slice holds the panel's entries and nothing else. */
function panel(aside: string, kind: string): string {
  const at = aside.indexOf(`id="navbar-${kind}-panel"`);
  if (at === -1) {
    throw new Error(`no ${kind} panel in the navbar`);
  }
  const next = aside.indexOf('data-split-section=', at);

  return aside.slice(aside.lastIndexOf('<', at), next === -1 ? undefined : next);
}

describe('the sidebar on tag and topic pages in the built output', () => {
  const site = getSite();
  /* A nested tag where there is one, since its section must open for it and for the tag it nests under. */
  const tag = [...site.tags.keys()].find((path) => path.includes('/')) ?? [...site.tags.keys()][0];
  const topic = [...site.topics.keys()][0];

  it('has a tag and a topic to check, so the checks below are not vacuous', () => {
    expect(tag).toBeDefined();
    expect(topic).toBeDefined();
  });

  for (const [kind, path] of [
    ['tags', tag],
    ['topics', topic],
  ] as const) {
    it(`opens the ${kind} section on its own listing page with that entry marked as the page`, () => {
      if (path === undefined) {
        throw new Error(`no ${kind} in the site`);
      }
      const href = `/${kind}/${path}/`;
      const aside = navbar(built(href));
      const list = panel(aside, kind);

      expect(toggle(aside, kind)).toContain('aria-expanded="true"');
      expect(list).not.toMatch(/^<div[^>]*display:\s*none/);
      expect(list).toMatch(new RegExp(`<a[^>]*(?:aria-current="page"[^>]*href="${href}"|href="${href}"[^>]*aria-current="page")`));
    });
  }

  it('opens nothing on the home page', () => {
    expect(navbar(built('/')).match(/aria-expanded="true"/g)).toBeNull();
  });

  it('gives every view-transition name on a page to one element only, or the transition is abandoned', () => {
    for (const url of ['/', `/tags/${tag ?? ''}/`, `/topics/${topic ?? ''}/`]) {
      const names = [...built(url).matchAll(/view-transition-name:\s*([^;"]+)/g)].map((match) => match[1]);

      expect(names.length, url).toBeGreaterThan(0);
      expect(names.length - new Set(names).size, url).toBe(0);
    }
  });

  it('animates the sidebar sections with the site name between pages, only for readers who allow motion', () => {
    expect(css).toMatch(/prefers-reduced-motion:\s*no-preference[\s\S]*::view-transition-group\(\.sidebar-collection\)[^{}]*\{[^}]*animation-duration:\.?45/);
  });
});

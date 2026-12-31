import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { getSite } from '../../src/lib/site';
import { titleCase } from '../../src/lib/title-case';

const out = join(process.cwd(), 'out');

function page(section: 'tags' | 'topics', path: string): string {
  return readFileSync(join(out, section, path, 'index.html'), 'utf8');
}

describe('topic and tag pages in the built output', () => {
  const site = getSite();

  it('list every published article they carry, newest first, whether or not the topic has a page of its own', () => {
    for (const [section, group] of [
      ['topics', site.topics],
      ['tags', site.tags],
    ] as const) {
      for (const [path, docs] of group) {
        const html = page(section, path);
        const urls = [...html.matchAll(/mantine-List-itemLabel"><a [^>]*href="(\/(?:posts|pages)\/[^"]*)"/g)].map((match) => match[1]);
        const expected = [...docs].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).map((doc) => doc.url);

        expect(urls, `${section}/${path}`).toEqual(expected);
        expect(html, `${section}/${path}`).not.toContain('not written yet');
      }
    }
  });

  it('has at least one topic that lists articles, so the check above is not vacuous', () => {
    expect(site.topics.size).toBeGreaterThan(0);
    expect(site.tags.size).toBeGreaterThan(0);
  });

  it('files no name in both spaces', () => {
    expect([...site.tags.keys()].filter((path) => site.topics.has(path))).toEqual([]);
  });

  it('sends a name asked for in the other space to the page where it lists', () => {
    for (const [section, other, group] of [
      ['tags', 'topics', site.topics],
      ['topics', 'tags', site.tags],
    ] as const) {
      for (const path of group.keys()) {
        if (site.published.has(`/${section}/${path}/`)) {
          continue;
        }
        const html = page(section, path);

        const refresh = /<meta[^>]*http-equiv="refresh"[^>]*>/.exec(html)?.[0] ?? '';

        expect(refresh, `${section}/${path}`).toMatch(new RegExp(`content="\\d+;\\s*url=/${other}/${path}/"`));
        expect(html, `${section}/${path}`).not.toMatch(/mantine-List-itemLabel"><a [^>]*href="\/(?:posts|pages)\//);
      }
    }
  });
});

describe('sidebar in the built output', () => {
  const site = getSite();
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  const aside = /<nav[^>]*data-site-navbar[^>]*>([\s\S]*?)<\/nav>/.exec(home)?.[1] ?? '';

  it('links every topic a published article carries, in title case', () => {
    const labels = [...aside.matchAll(/<a[^>]*href="\/topics\/([^"]+)\/"[^>]*>(?:(?!<\/a>)[\s\S])*?NavLink-label">([^<]*)<\/span>/g)].map((match) => [match[1], match[2]]);

    expect(labels.map(([path]) => path).sort((a, b) => (a ?? '').localeCompare(b ?? ''))).toEqual([...site.topics.keys()].sort((a, b) => a.localeCompare(b)));
    const roots = labels.filter(([path]) => !(path ?? '').includes('/'));
    const counts = roots.map(([path]) => site.topics.get(path ?? '')?.length ?? 0);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    for (const [, label] of labels) {
      expect(label).toBe(titleCase(label ?? ''));
    }
  });

  it('is a Mantine navbar that scrolls on its own, with uniform top-level links and split buttons closed until clicked', () => {
    expect(aside).not.toContain('mantine-Accordion');
    for (const [href, label] of [
      ['/timeline/', 'timeline'],
      ['/posts/', 'blog'],
      ['/pages/', 'pages'],
      ['/graph/', 'graph'],
      ['/topics/', 'topics'],
      ['/tags/', 'tags'],
    ] as const) {
      expect(aside).toMatch(new RegExp(`<a[^>]*class="[^"]*mantine-NavLink-root[^"]*"[^>]*href="${href}"[^>]*>[\\s\\S]*?>${label}<`));
    }
    expect(aside).toContain('aria-controls="navbar-topics-panel"');
    expect(aside).toContain('aria-controls="navbar-tags-panel"');
    expect(aside.match(/<button[^>]*aria-expanded="false"/g)).toHaveLength(2);
    expect(aside).not.toContain('aria-expanded="true"');
    expect(home).toMatch(/<nav[^>]*class="[^"]*mantine-AppShell-navbar[^"]*"[^>]*data-site-navbar/);
    expect(home).toMatch(/mantine-ScrollArea-root/);
    expect(home).toMatch(/<nav[^>]*data-site-navbar[^>]*mantine-visible-from-sm|<nav[^>]*mantine-visible-from-sm[^>]*data-site-navbar/);
  });

  it('has the same sidebar on a topic page, marking its own entry and active section', () => {
    for (const topicSlug of [...getSite().topics.keys()].slice(0, 1)) {
      const topic = readFileSync(join(out, 'topics', topicSlug, 'index.html'), 'utf8');
      const topicAside = /<nav[^>]*data-site-navbar[^>]*>([\s\S]*?)<\/nav>/.exec(topic)?.[1] ?? '';

      expect(topic).toMatch(new RegExp(`aria-current="page"[^>]*href="/topics/${topicSlug}/"|href="/topics/${topicSlug}/"[^>]*aria-current="page"`));
      expect(topicAside).toMatch(/<a[^>]*data-active="true"[^>]*href="\/topics\/"|<a[^>]*href="\/topics\/"[^>]*data-active="true"/);
      expect(topicAside).not.toMatch(/<a[^>]*aria-current="page"[^>]*href="\/topics\/"|<a[^>]*href="\/topics\/"[^>]*aria-current="page"/);
    }
  });
});

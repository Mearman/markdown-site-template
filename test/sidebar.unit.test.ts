import { describe, expect, it } from 'vitest';

import type { Doc, Topic } from '../src/lib/model';
import { openSections, tagEntries, topicEntries, viewTransitionName } from '../src/lib/sidebar';
import type { SidebarEntry } from '../src/lib/sidebar';

function docs(count: number): readonly Doc[] {
  return Array.from({ length: count }, (_, index) => ({ body: '', data: {}, kind: 'post', path: `posts/${String(index)}.md`, published: true, slug: String(index), title: 'T', url: `/posts/${String(index)}/` }) as unknown as Doc);
}

const three = 3;
const seventeen = 17;

describe('sidebar entries', () => {
  it('orders topics by count, then alphabetically, with each nested topic under its parent', () => {
    const topics = new Map([
      ['rapid-prototyping-and-3d-printing', docs(2)],
      ['ai/machine-learning', docs(1)],
      ['ai/vision', docs(2)],
      ['ai', docs(three)],
      ['coding-agents', docs(seventeen)],
      ['blockchain', docs(2)],
    ]);
    const entries = topicEntries(topics, new Map());

    expect(entries.map((entry) => entry.label)).toEqual(['Coding Agents', 'AI', 'Vision', 'Machine Learning', 'Blockchain', 'Rapid Prototyping and 3D Printing']);
    expect(entries.map((entry) => entry.depth)).toEqual([0, 0, 1, 1, 0, 0]);
    expect(entries.map((entry) => entry.href)).toEqual(['/topics/coding-agents/', '/topics/ai/', '/topics/ai/vision/', '/topics/ai/machine-learning/', '/topics/blockchain/', '/topics/rapid-prototyping-and-3d-printing/']);
    expect(entries.map((entry) => entry.count)).toEqual([seventeen, three, 2, 1, 2, 2]);
  });

  it('names a defined topic by its title, in title case', () => {
    const defined = new Map<string, Topic>([['app-development', { description: 'd', page: 'topics/app-development.md', published: true, slug: 'app-development', title: 'App Development' }]]);

    expect(topicEntries(new Map([['app-development', docs(1)]]), defined)[0]?.label).toBe('App Development');
  });

  it('lists tags as they are written, with a hash, by count then alphabetically', () => {
    const entries = tagEntries(new Map([['zod', docs(1)], ['a/b', docs(2)], ['a', docs(2)], ['mutation-testing', docs(2)], ['hooks', docs(three)]]));

    expect(entries.map((entry) => entry.label)).toEqual(['#hooks', '#a', '#b', '#mutation-testing', '#zod']);
    expect(entries.map((entry) => entry.href)).toEqual(['/tags/hooks/', '/tags/a/', '/tags/a/b/', '/tags/mutation-testing/', '/tags/zod/']);
    expect(entries.map((entry) => entry.depth)).toEqual([0, 0, 1, 0, 0]);
  });

  it('is empty when nothing is carried', () => {
    expect(topicEntries(new Map(), new Map())).toEqual([]);
    expect(tagEntries(new Map())).toEqual([]);
  });
});

describe('open sections', () => {
  const entry = (kind: 'tags' | 'topics', path: string): SidebarEntry => ({ count: 1, depth: path.split('/').length - 1, href: `/${kind}/${path}/`, label: path, path });
  /* `ai` is a topic while `ai/ml` and `writing` are tags, as a site with a topic page for `ai` alone would file them. */
  const entries = { tags: [entry('tags', 'ai/ml'), entry('tags', 'writing'), entry('tags', 'a1/b')], topics: [entry('topics', 'ai'), entry('topics', 'rust')] };

  it('opens the section holding a tag page', () => {
    expect([...openSections('/tags/writing/', entries)]).toEqual(['tags']);
  });

  it('opens the section holding a topic page', () => {
    expect([...openSections('/topics/rust/', entries)]).toEqual(['topics']);
  });

  it('opens the section holding each ancestor of a nested tag, as well as its own', () => {
    expect(new Set(openSections('/tags/ai/ml/', entries))).toEqual(new Set(['tags', 'topics']));
  });

  it('opens the section a name really lives in when the page is the redirect from the other space', () => {
    expect([...openSections('/tags/rust/', entries)]).toEqual(['topics']);
    expect([...openSections('/topics/writing/', entries)]).toEqual(['tags']);
  });

  it('opens nothing on a page outside both sections or for a name nothing carries', () => {
    for (const pathname of ['/', '/posts/', '/posts/2024-01-01-x/', '/tags/', '/topics/', '/tags/unknown/', null]) {
      expect([...openSections(pathname, entries)], String(pathname)).toEqual([]);
    }
  });
});

describe('sidebar view-transition names', () => {
  const ident = /^-?(?:[_a-z]|[^\0-\x7f]|\\[0-9a-f]{1,6} ?)(?:[\w-]|[^\0-\x7f])*$/i;
  /* Names CSS reserves for `view-transition-name` or as CSS-wide keywords, which a generated name must never equal. */
  const reserved = new Set(['auto', 'none', 'match-element', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', 'default', 'site-name']);
  const ids = ['tags', 'topics', 'ai/ml', '3d-printing', '3d/printing', 'a_b', 'a_2f_b', 'A/B', 'a b', 'a--b', 'none', 'café', '', '_'];

  it('gives every id a valid custom ident that no CSS keyword or other named element takes', () => {
    for (const id of ids) {
      const name = viewTransitionName(id);
      expect(name, id).toMatch(ident);
      expect(name, id).toMatch(/^[a-z][a-z0-9_-]*$/);
      expect(reserved.has(name), id).toBe(false);
    }
  });

  it('gives different ids different names, so no two collections share one', () => {
    const names = ids.map((id) => viewTransitionName(id));

    expect(new Set(names).size).toBe(ids.length);
  });

  it('is deterministic, so a collection keeps its name from one page to the next', () => {
    expect(viewTransitionName('ai/ml')).toBe(viewTransitionName('ai/ml'));
  });
});

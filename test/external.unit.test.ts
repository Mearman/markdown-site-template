import { describe, expect, it } from 'vitest';

import { buildUrlSubgraphs, stripSubgraphPrefix, titleFromHtml, unwrapArchive, urlLabel } from '../src/lib/external';
import type { UrlItem } from '../src/lib/external';

const ext = (url: string): UrlItem => ({ id: `external:${url}`, url });

describe('unwrapArchive', () => {
  it('unwraps a snapshot to the page it copies and leaves other URLs alone', () => {
    expect(unwrapArchive('http://web.archive.org/web/20231203122643/https://www.nature.com/articles/183225a0.pdf')).toBe('https://www.nature.com/articles/183225a0.pdf');
    expect(unwrapArchive('https://web.archive.org/web/2026id_/https://example.com/x')).toBe('https://example.com/x');
    expect(unwrapArchive('https://example.com/web/1/x')).toBe('https://example.com/web/1/x');
  });
});

describe('buildUrlSubgraphs', () => {
  it('collapses a host with a single URL, however deep, leaving no subgraph', () => {
    expect(buildUrlSubgraphs([ext('https://www.nature.com/articles/183225a0.pdf')])).toEqual([]);
  });

  it('keeps nested single-child subgraph levels around a branching group while dropping single-leaf wrappers', () => {
    const subgraphs = buildUrlSubgraphs([ext('https://example.com/a/b/one'), ext('https://example.com/a/b/two')]);

    expect(subgraphs).toEqual([
      {
        id: 'subgraph:https://example.com',
        label: 'example.com',
        nodes: [],
        subgraphs: ['subgraph:https://example.com/a'],
        url: 'https://example.com',
      },
      {
        id: 'subgraph:https://example.com/a',
        label: 'a',
        nodes: [],
        parent: 'subgraph:https://example.com',
        subgraphs: ['subgraph:https://example.com/a/b'],
        url: 'https://example.com/a',
      },
      {
        id: 'subgraph:https://example.com/a/b',
        label: 'b',
        nodes: ['external:https://example.com/a/b/one', 'external:https://example.com/a/b/two'],
        parent: 'subgraph:https://example.com/a',
        subgraphs: [],
        url: 'https://example.com/a/b',
      },
    ]);
  });

  it('groups under the host when the paths branch at the host', () => {
    const subgraphs = buildUrlSubgraphs([ext('https://example.com/x/1'), ext('https://example.com/y/1')]);

    expect(subgraphs).toEqual([
      {
        id: 'subgraph:https://example.com',
        label: 'example.com',
        nodes: ['external:https://example.com/x/1', 'external:https://example.com/y/1'],
        subgraphs: [],
        url: 'https://example.com',
      },
    ]);
  });

  it('keeps single-child parent subgraphs like github.com/rust-lang and gives each linked prefix URL its own child node', () => {
    const items: readonly UrlItem[] = [
      { id: 'repo:octocat/one', url: 'https://github.com/octocat/one' },
      { id: 'repo:octocat/two', url: 'https://github.com/octocat/two' },
      ext('https://github.com/rust-lang/rust'),
      ext('https://github.com/rust-lang/rust/blob/main/AGENTS.md'),
      ext('https://github.com/rust-lang/rust/commit/a'),
      ext('https://github.com/rust-lang/rust/commit/b'),
    ];
    const subgraphs = buildUrlSubgraphs(items);
    const byId = new Map(subgraphs.map((sg) => [sg.id, sg] as const));

    expect(subgraphs.map((sg) => sg.id)).toEqual([
      'subgraph:https://github.com',
      'subgraph:https://github.com/octocat',
      'subgraph:https://github.com/rust-lang',
      'subgraph:https://github.com/rust-lang/rust',
      'subgraph:https://github.com/rust-lang/rust/commit',
    ]);
    expect(byId.get('subgraph:https://github.com/rust-lang')).toEqual({
      id: 'subgraph:https://github.com/rust-lang',
      label: 'rust-lang',
      nodes: [],
      parent: 'subgraph:https://github.com',
      subgraphs: ['subgraph:https://github.com/rust-lang/rust'],
      url: 'https://github.com/rust-lang',
    });
    expect(byId.get('subgraph:https://github.com/rust-lang/rust')).toEqual({
      id: 'subgraph:https://github.com/rust-lang/rust',
      label: 'rust',
      nodes: ['external:https://github.com/rust-lang/rust', 'external:https://github.com/rust-lang/rust/blob/main/AGENTS.md'],
      parent: 'subgraph:https://github.com/rust-lang',
      subgraphs: ['subgraph:https://github.com/rust-lang/rust/commit'],
      url: 'https://github.com/rust-lang/rust',
    });
    expect(byId.get('subgraph:https://github.com/rust-lang/rust/commit')?.nodes).toEqual([
      'external:https://github.com/rust-lang/rust/commit/a',
      'external:https://github.com/rust-lang/rust/commit/b',
    ]);
  });

  it('keeps a linked prefix page inside its subgraph and nests single-child chains cleanly', () => {
    const items: readonly UrlItem[] = [
      ext('https://github.com/cia-foundation/TempleOS'),
      ext('https://github.com/cia-foundation/TempleOS/blob/archive/Doc/Charter.DD'),
      ext('https://github.com/cia-foundation/TempleOS/blob/archive/Doc/Glossary.DD'),
      { id: 'repo:octocat/one', url: 'https://github.com/octocat/one' },
      { id: 'repo:octocat/two', url: 'https://github.com/octocat/two' },
    ];
    const subgraphs = buildUrlSubgraphs(items);
    const byId = new Map(subgraphs.map((sg) => [sg.id, sg] as const));

    expect(byId.get('subgraph:https://github.com/cia-foundation')).toEqual({
      id: 'subgraph:https://github.com/cia-foundation',
      label: 'cia-foundation',
      nodes: [],
      parent: 'subgraph:https://github.com',
      subgraphs: ['subgraph:https://github.com/cia-foundation/TempleOS'],
      url: 'https://github.com/cia-foundation',
    });
    expect(byId.get('subgraph:https://github.com/cia-foundation/TempleOS')).toEqual({
      id: 'subgraph:https://github.com/cia-foundation/TempleOS',
      label: 'TempleOS',
      nodes: ['external:https://github.com/cia-foundation/TempleOS'],
      parent: 'subgraph:https://github.com/cia-foundation',
      subgraphs: ['subgraph:https://github.com/cia-foundation/TempleOS/blob'],
      url: 'https://github.com/cia-foundation/TempleOS',
    });
    expect(byId.get('subgraph:https://github.com/cia-foundation/TempleOS/blob')).toEqual({
      id: 'subgraph:https://github.com/cia-foundation/TempleOS/blob',
      label: 'blob',
      nodes: [],
      parent: 'subgraph:https://github.com/cia-foundation/TempleOS',
      subgraphs: ['subgraph:https://github.com/cia-foundation/TempleOS/blob/archive'],
      url: 'https://github.com/cia-foundation/TempleOS/blob',
    });
    expect(byId.get('subgraph:https://github.com/cia-foundation/TempleOS/blob/archive')).toEqual({
      id: 'subgraph:https://github.com/cia-foundation/TempleOS/blob/archive',
      label: 'archive',
      nodes: [],
      parent: 'subgraph:https://github.com/cia-foundation/TempleOS/blob',
      subgraphs: ['subgraph:https://github.com/cia-foundation/TempleOS/blob/archive/Doc'],
      url: 'https://github.com/cia-foundation/TempleOS/blob/archive',
    });
    expect(byId.get('subgraph:https://github.com/cia-foundation/TempleOS/blob/archive/Doc')).toEqual({
      id: 'subgraph:https://github.com/cia-foundation/TempleOS/blob/archive/Doc',
      label: 'Doc',
      nodes: [
        'external:https://github.com/cia-foundation/TempleOS/blob/archive/Doc/Charter.DD',
        'external:https://github.com/cia-foundation/TempleOS/blob/archive/Doc/Glossary.DD',
      ],
      parent: 'subgraph:https://github.com/cia-foundation/TempleOS/blob/archive',
      subgraphs: [],
      url: 'https://github.com/cia-foundation/TempleOS/blob/archive/Doc',
    });
  });

  it('gives the same result for any input order and prefers bare host over www.', () => {
    const items = [
      ext('https://b.example/z'),
      ext('https://www.a.example/p/1'),
      ext('https://a.example/p/2'),
      ext('https://a.example/q'),
    ];
    const forward = buildUrlSubgraphs(items);
    const reversed = buildUrlSubgraphs([...items].reverse());

    expect(reversed).toEqual(forward);
    expect(forward[0]?.url).toBe('https://a.example');
  });
});

describe('stripSubgraphPrefix', () => {
  it('strips matching ancestor path segments and redundant trailing branch refs while keeping unmatched text intact', () => {
    expect(stripSubgraphPrefix('TempleOS/Doc/Charter.DD at archive', ['github.com', 'cia-foundation', 'TempleOS', 'blob', 'archive', 'Doc'])).toBe('Charter.DD');
    expect(stripSubgraphPrefix('rust/AGENTS.md at main', ['github.com', 'rust-lang', 'rust'])).toBe('AGENTS.md at main');
    expect(stripSubgraphPrefix('cia-foundation/TempleOS', ['github.com', 'cia-foundation'])).toBe('TempleOS');
    expect(stripSubgraphPrefix('example-org/cascade', ['github.com', 'example-org'])).toBe('cascade');
    expect(stripSubgraphPrefix('example-org/pgkg', ['github.com'])).toBe('example-org/pgkg');
    expect(stripSubgraphPrefix('Standalone Title', ['github.com', 'rust-lang', 'rust'])).toBe('Standalone Title');
  });
});

describe('urlLabel', () => {
  it('labels a linked page whose title was never fetched by its URL: the last path segment and the host, or the host alone', () => {
    expect(urlLabel('https://a.example/files/ind-16-5_review.pdf')).toBe('ind 16 5 review (a.example)');
    expect(urlLabel('https://b.example/')).toBe('b.example');
  });
});

describe('titleFromHtml', () => {
  it('prefers the Open Graph title and drops a trailing site name', () => {
    const html = '<head><title>ignored</title><meta property="og:title" content="Mechanization of thought Processes | Nature"><meta property="og:site_name" content="Nature"></head>';

    expect(titleFromHtml(html)).toBe('Mechanization of thought Processes');
  });

  it('falls back to the title element and decodes entities', () => {
    expect(titleFromHtml('<title>Knowledge Areas &#8211; CS2023</title>')).toBe('Knowledge Areas - CS2023');
  });

  it('returns nothing when the page names no title', () => {
    expect(titleFromHtml('<body>x</body>')).toBeUndefined();
  });
});

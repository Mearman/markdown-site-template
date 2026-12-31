import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { buildGraph, externalLinks, neighbourhood } from '../src/lib/graph';
import { buildModel } from '../src/lib/model';

const files = {
  'topics/ai.md': '---\ntitle: AI\ndescription: Machine intelligence.\npublished: true\n---\n# AI\n',
  'pages/about.md': '---\ntitle: About\npublished: true\n---\n# About\n',
  'posts/2024-05-01-draft.md': '---\ntitle: SECRET draft title\ntags: [secret-topic, secret-tag]\n---\nSee [x](https://secret.example.com/)\n',
  'posts/2024-05-02-live.md': '---\ntitle: Live\npublished: true\ntags: [ai/ml, a/b]\nrepos: [example-org/pgkg]\n---\n[about](../pages/about.md) [draft](2024-05-01-draft.md) [later](2024-04-01-earlier.md) [e](https://example.com/)\n',
};

const titles = new Map([['https://example.com', 'Example Domain']]);

function build(): ReturnType<typeof buildGraph> {
  const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });

  return buildGraph(model, analyse(model, new Set(Object.keys(files))), titles);
}

const wideDepth = 3;

describe('buildGraph', () => {
  it('draws a tag with a topic page as a topic and every other tag as a tag, never both', () => {
    const graph = build();
    expect(graph.nodes.filter((n) => n.id.endsWith(':ai')).map((n) => `${n.kind}:${n.id}`)).toEqual(['topic:topic:ai']);
    expect(graph.nodes.find((n) => n.id === 'tag:ai/ml')).toMatchObject({ kind: 'tag', url: '/tags/ai/ml/' });
    expect(graph.nodes.find((n) => n.id === 'topic:ai')).toMatchObject({ url: '/topics/ai/' });
    expect(graph.edges).toContainEqual({ from: 'tag:ai/ml', kind: 'parent', to: 'topic:ai' });
  });

  it('contains published nodes, ghosts, hierarchy ancestors, repos and externals', () => {
    const ids = build().nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['page:about', 'post:live', 'ghost:post:draft', 'ghost:post:earlier', 'tag:ai/ml', 'topic:ai', 'tag:a/b', 'tag:a', 'repo:example-org/pgkg', 'external:https://example.com']));
  });

  it('never leaks a draft: its title, topics, tags and outbound links are absent and it links as an ordinary ghost', () => {
    const graph = build();
    const text = JSON.stringify(graph);
    for (const secret of ['SECRET', 'secret-topic', 'secret-tag', 'secret.example.com']) {
      expect(text).not.toContain(secret);
    }
    const draft = graph.nodes.find((n) => n.id === 'ghost:post:draft');
    const later = graph.nodes.find((n) => n.id === 'ghost:post:earlier');
    expect(draft).toMatchObject({ kind: 'ghost', label: 'draft' });
    expect(Object.keys(draft ?? {}).sort()).toEqual(Object.keys(later ?? {}).sort());
  });

  it('draws each edge once, however many times a page links to the same target', () => {
    const twice = { ...files, 'pages/twice.md': '---\ntitle: Twice\npublished: true\n---\n[a](about.md) [b](about.md)\n' };
    const model = buildModel({ files: new Map(Object.entries(twice)), repos: [] });
    const graph = buildGraph(model, analyse(model, new Set(Object.keys(twice))), titles);
    expect(graph.edges.filter((e) => e.from === 'page:twice' && e.to === 'page:about')).toHaveLength(1);
    const keys = graph.edges.map((e) => `${e.from}>${e.to}>${e.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('returns exactly the neighbourhood at each depth', () => {
    const graph = build();
    expect([...neighbourhood(graph, 'topic:ai', 1).ids].sort()).toEqual(['tag:ai/ml', 'topic:ai']);
    expect(neighbourhood(graph, 'topic:ai', 2).ids.has('post:live')).toBe(true);
    expect(neighbourhood(graph, 'topic:ai', 2).ids.has('page:about')).toBe(false);
    expect(neighbourhood(graph, 'topic:ai', wideDepth).ids.has('page:about')).toBe(true);
  });

  it('draws no node or parent edge for a nested topic or tag that only a draft carries', () => {
    const withDraft = {
      ...files,
      'posts/2024-05-03-nested.md': '---\ntitle: Nested draft\ntags: [secret/deep/path, hidden/leaf]\n---\nBody\n',
    };
    const model = buildModel({ files: new Map(Object.entries(withDraft)), repos: [] });
    const text = JSON.stringify(buildGraph(model, analyse(model, new Set(Object.keys(withDraft))), titles));
    expect(text).not.toContain('secret/');
    expect(text).not.toContain('hidden');
  });

  it('excludes unlisted documents, topics, tags, repos, external links and inbound links from the graph', () => {
    const withUnlisted = {
      ...files,
      'topics/unlisted-topic.md': '---\ntitle: Unlisted Topic\ndescription: Direct link only.\npublished: unlisted\n---\nBody\n',
      'posts/2024-05-03-unlisted.md':
        '---\ntitle: UNLISTED post\npublished: unlisted\ntags: [unlisted-topic, unlisted/deep]\nrepos: [example-org/unlisted]\n---\nSee [about](../pages/about.md), [missing](2024-04-02-unlisted-missing.md) and [x](https://unlisted.example.com/).\n',
      'pages/caller.md': '---\ntitle: Caller\npublished: true\n---\nLinks to [unlisted](../posts/2024-05-03-unlisted.md).\n',
    };
    const baseModel = buildModel({ files: new Map(Object.entries(files)), repos: [] });
    const baseExternal = externalLinks(analyse(baseModel, new Set(Object.keys(files))), new Set(['page:about', 'post:live'])).linked;
    const model = buildModel({ files: new Map(Object.entries(withUnlisted)), repos: [] });
    const analysis = analyse(model, new Set(Object.keys(withUnlisted)));
    const graph = buildGraph(model, analysis, titles);
    const text = JSON.stringify(graph);
    for (const hidden of ['UNLISTED', 'unlisted-topic', 'unlisted/deep', 'example-org/unlisted', 'unlisted.example.com', 'unlisted-missing', 'post:unlisted', 'ghost:post:unlisted']) {
      expect(text).not.toContain(hidden);
    }
    expect(externalLinks(analysis, new Set(['page:about', 'page:caller', 'post:live'])).linked).toEqual(baseExternal);
  });

  it('groups external pages and repos into tight URL subgraphs with separate prefix nodes and no draft leaks', () => {
    const nested = {
      ...files,
      'posts/2024-05-03-draft-gh.md': '---\ntitle: Secret draft\nrepos: [rust-lang/secret-repo]\n---\n[secret](https://github.com/rust-lang/secret-page)\n',
      'posts/2024-05-04-unlisted-gh.md': '---\ntitle: Unlisted gh\npublished: unlisted\nrepos: [rust-lang/unlisted-repo]\n---\n[unlisted](https://github.com/rust-lang/unlisted-page)\n',
      'posts/2024-05-05-rust.md':
        '---\ntitle: Rust links\npublished: true\nrepos: [octocat/one, octocat/two]\n---\n[root](https://github.com/rust-lang/rust) [agents](https://github.com/rust-lang/rust/blob/main/AGENTS.md) [c1](https://github.com/rust-lang/rust/commit/1) [c2](https://github.com/rust-lang/rust/commit/2)\n',
    };
    const rustTitles = new Map([
      ...titles,
      ['https://github.com/rust-lang/rust', 'rust-lang/rust'],
      ['https://github.com/rust-lang/rust/blob/main/AGENTS.md', 'rust/AGENTS.md at main'],
    ]);
    const model = buildModel({ files: new Map(Object.entries(nested)), repos: [] });
    const graph = buildGraph(model, analyse(model, new Set(Object.keys(nested))), rustTitles);
    const text = JSON.stringify(graph);

    expect(text).not.toContain('secret-repo');
    expect(text).not.toContain('secret-page');
    expect(text).not.toContain('unlisted-repo');
    expect(text).not.toContain('unlisted-page');
    expect(graph.nodes.find((n) => n.id === 'external:https://github.com')).toBeUndefined();
    expect(graph.edges.filter((e) => e.kind === 'parent' && e.from.startsWith('external:'))).toEqual([]);
    expect(graph.subgraphs.map((sg) => sg.id)).toEqual([
      'subgraph:https://github.com',
      'subgraph:https://github.com/octocat',
      'subgraph:https://github.com/rust-lang',
      'subgraph:https://github.com/rust-lang/rust',
      'subgraph:https://github.com/rust-lang/rust/commit',
    ]);
    expect(graph.subgraphs.find((sg) => sg.id === 'subgraph:https://github.com/rust-lang/rust')?.nodes).toContain('external:https://github.com/rust-lang/rust');
    expect(graph.nodes.find((n) => n.id === 'external:https://github.com/rust-lang/rust')?.label).toBe('rust');
    expect(graph.nodes.find((n) => n.id === 'external:https://github.com/rust-lang/rust/blob/main/AGENTS.md')?.label).toBe('AGENTS.md at main');
    expect(graph.nodes.find((n) => n.id === 'repo:octocat/one')?.label).toBe('one');
    expect(graph.nodes.find((n) => n.id === 'repo:octocat/two')?.label).toBe('two');
    expect(graph.nodes.find((n) => n.id === 'repo:example-org/pgkg')?.label).toBe('example-org/pgkg');
  });

  it('drops the owner prefix inside an owner/repo subgraph and keeps it when a repo is ungrouped', () => {
    const nestedFiles = {
      ...files,
      'posts/2024-05-05-tool.md': '---\ntitle: Tool links\npublished: true\nrepos: [OrgA/tool]\n---\n[releases](https://github.com/OrgA/tool/releases) [tags](https://github.com/OrgA/tool/tags)\n',
    };
    const nestedModel = buildModel({ files: new Map(Object.entries(nestedFiles)), repos: [] });
    const nestedGraph = buildGraph(nestedModel, analyse(nestedModel, new Set(Object.keys(nestedFiles))), titles);

    expect(nestedGraph.subgraphs.map((sg) => sg.id)).toEqual([
      'subgraph:https://github.com',
      'subgraph:https://github.com/OrgA',
      'subgraph:https://github.com/OrgA/tool',
    ]);
    expect(nestedGraph.subgraphs.find((sg) => sg.id === 'subgraph:https://github.com/OrgA/tool')?.nodes).toContain('repo:OrgA/tool');
    expect(nestedGraph.nodes.find((n) => n.id === 'repo:OrgA/tool')?.label).toBe('tool');
    expect(nestedGraph.nodes.find((n) => n.id === 'repo:example-org/pgkg')?.label).toBe('example-org/pgkg');

    const soloFiles = {
      'posts/2024-05-02-solo.md': '---\ntitle: Solo\npublished: true\nrepos: [OrgB/solo]\n---\nBody\n',
    };
    const soloModel = buildModel({ files: new Map(Object.entries(soloFiles)), repos: [] });
    const soloGraph = buildGraph(soloModel, analyse(soloModel, new Set(Object.keys(soloFiles))), new Map());

    expect(soloGraph.subgraphs).toEqual([]);
    expect(soloGraph.nodes.find((n) => n.id === 'repo:OrgB/solo')?.label).toBe('OrgB/solo');
  });
});

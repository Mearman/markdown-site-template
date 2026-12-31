import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { buildGraph } from '../src/lib/graph';
import type { Graph } from '../src/lib/graph';
import { localGraph } from '../src/lib/local-graph';
import { buildModel } from '../src/lib/model';

const files = {
  'topics/ai.md': '---\ntitle: AI\ndescription: Machine intelligence.\npublished: true\n---\n# AI\n',
  'pages/about.md': '---\ntitle: About\npublished: true\n---\n# About\n\n[home](../posts/2024-05-03-other.md)\n',
  'posts/2024-05-01-draft.md': '---\ntitle: SECRET draft title\ntags: [secret-topic]\n---\nSee [x](https://secret.example.com/) and [live](2024-05-02-live.md)\n',
  'posts/2024-05-02-live.md': '---\ntitle: Live\npublished: true\ntags: [ai/ml]\nrepos: [example-org/pgkg]\n---\n[about](../pages/about.md) [again](../pages/about.md) [me](2024-05-02-live.md) [draft](2024-05-01-draft.md) [later](2024-04-01-earlier.md) [e](https://example.com/)\n',
  'posts/2024-05-03-other.md': '---\ntitle: Other\npublished: true\n---\n[live](2024-05-02-live.md)\n',
  'posts/2024-05-04-alone.md': '---\ntitle: Alone\npublished: true\n---\nNothing links here and this links nowhere.\n',
};

function build(): Graph {
  const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });

  return buildGraph(model, analyse(model, new Set(Object.keys(files))), new Map([['https://example.com', 'Example Domain']]));
}

describe('localGraph', () => {
  it('holds the page, its outgoing links, its backlinks and its tags and repos, and nothing two steps away', () => {
    const local = localGraph(build(), 'post:live');
    expect([...(local?.nodes ?? [])].map((n) => n.id).sort()).toEqual(['ghost:post:draft', 'ghost:post:earlier', 'page:about', 'post:live', 'post:other', 'repo:example-org/pgkg', 'tag:ai/ml']);
  });

  it('keeps an edge between two neighbours, so the panel shows how they relate', () => {
    expect(localGraph(build(), 'post:live')?.edges).toContainEqual({ from: 'page:about', kind: 'link', to: 'post:other' });
  });

  it('leaves out external pages, whose links the prose already shows', () => {
    const local = localGraph(build(), 'post:live');
    expect(local?.nodes.some((n) => n.kind === 'external')).toBe(false);
    expect(local?.edges.some((e) => e.from.startsWith('external:') || e.to.startsWith('external:'))).toBe(false);
  });

  it('draws no self-link and no edge twice', () => {
    const graph = build();
    expect(graph.edges).toContainEqual({ from: 'post:live', kind: 'link', to: 'post:live' });
    const edges = localGraph(graph, 'post:live')?.edges ?? [];
    expect(edges.some((e) => e.from === e.to)).toBe(false);
    const keys = edges.map((e) => `${e.from}>${e.to}>${e.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('shows a draft only as the ghost any unwritten page is, and never a draft that links in', () => {
    const local = localGraph(build(), 'post:live');
    const text = JSON.stringify(local);
    for (const secret of ['SECRET', 'secret-topic', 'secret.example.com']) {
      expect(text).not.toContain(secret);
    }
    expect(local?.nodes.map((n) => n.id)).not.toContain('post:draft');
    const draft = local?.nodes.find((n) => n.id === 'ghost:post:draft');
    const never = local?.nodes.find((n) => n.id === 'ghost:post:earlier');
    expect(draft).toMatchObject({ kind: 'ghost', label: 'draft' });
    expect(Object.keys(draft ?? {}).sort()).toEqual(Object.keys(never ?? {}).sort());
    expect(local?.edges.filter((e) => e.to === 'post:live').map((e) => e.from)).toEqual(['post:other']);
  });

  it('has nothing to show for a page with no neighbours', () => {
    expect(localGraph(build(), 'post:alone')).toBeUndefined();
  });

  it('reaches further at a greater depth', () => {
    expect(localGraph(build(), 'post:live', 2)?.nodes.some((n) => n.id === 'topic:ai')).toBe(true);
  });

  it('keeps the owner prefix on repo labels even when the full graph groups them under an org subgraph', () => {
    const groupedFiles = {
      ...files,
      'posts/2024-05-05-grouped.md': '---\ntitle: Grouped repos\npublished: true\nrepos: [octocat/one, octocat/two]\n---\nBody\n',
    };
    const model = buildModel({ files: new Map(Object.entries(groupedFiles)), repos: [] });
    const full = buildGraph(model, analyse(model, new Set(Object.keys(groupedFiles))), new Map([['https://example.com', 'Example Domain']]));

    expect(full.nodes.find((n) => n.id === 'repo:octocat/one')?.label).toBe('one');
    expect(localGraph(full, 'post:grouped')?.nodes.find((n) => n.id === 'repo:octocat/one')?.label).toBe('octocat/one');
    expect(localGraph(full, 'post:grouped')?.nodes.find((n) => n.id === 'repo:octocat/two')?.label).toBe('octocat/two');
  });
});

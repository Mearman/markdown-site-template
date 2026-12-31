import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const out = join(process.cwd(), 'out');

/* The site graph the build published, read as data and narrowed to the fields this test needs. */
function graphData(): { readonly edges: readonly { readonly from: string; readonly to: string }[]; readonly nodes: readonly { readonly id: string; readonly kind: string; readonly url: string }[] } {
  const parsed: unknown = JSON.parse(readFileSync(join(out, 'graph.json'), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !('edges' in parsed) || !('nodes' in parsed) || !Array.isArray(parsed.edges) || !Array.isArray(parsed.nodes)) {
    throw new Error('graph.json is not a graph');
  }
  const text = (value: unknown, key: string): string => {
    if (typeof value !== 'object' || value === null || !(key in value)) {
      throw new Error(`graph.json entry has no ${key}`);
    }
    const field: unknown = Reflect.get(value, key);
    if (typeof field !== 'string') {
      throw new Error(`graph.json entry's ${key} is not text`);
    }

    return field;
  };

  return {
    edges: parsed.edges.map((edge: unknown) => ({ from: text(edge, 'from'), to: text(edge, 'to') })),
    nodes: parsed.nodes.map((node: unknown) => ({ id: text(node, 'id'), kind: text(node, 'kind'), url: text(node, 'url') })),
  };
}

const graph = graphData();
const byId = new Map(graph.nodes.map((node) => [node.id, node]));
const posts = graph.nodes.filter((node) => node.kind === 'post' && existsSync(join(out, node.url, 'index.html')));

/* A post's neighbours in the published graph, leaving out itself and external pages, which the panel does not draw. */
function neighboursOf(id: string): ReadonlySet<string> {
  const found = new Set<string>();
  for (const edge of graph.edges) {
    for (const [a, b] of [[edge.from, edge.to], [edge.to, edge.from]] as const) {
      if (a === id && b !== id && byId.get(b)?.kind !== 'external') {
        found.add(b);
      }
    }
  }

  return found;
}

function panelOf(url: string): string {
  const html = readFileSync(join(out, url, 'index.html'), 'utf8');

  return /<figure[^>]*data-local-graph[\s\S]*?<\/figure>/u.exec(html)?.[0] ?? '';
}

describe('the local graph panel in the built output', () => {
  it('is drawn on a post exactly when the post has a neighbour in the published graph', () => {
    expect(posts.length).toBeGreaterThan(0);
    for (const post of posts) {
      expect(panelOf(post.url) !== '', post.url).toBe(neighboursOf(post.id).size > 0);
    }
  });

  it('links only to the post itself and its published or ghost neighbours, so a draft is at most the ghost the site map draws', () => {
    /* graph.json holds published documents and ghosts only, so a URL outside both would be a draft's. */
    const published = new Set(graph.nodes.filter((node) => node.kind !== 'ghost').map((node) => node.url));
    const ghosts = new Set(graph.nodes.filter((node) => node.kind === 'ghost').map((node) => node.url));
    for (const post of posts.filter((each) => neighboursOf(each.id).size > 0)) {
      const panel = panelOf(post.url);
      const hrefs = [...panel.matchAll(/<a\b[^>]*href="([^"]+)"/gu)].map((match) => match[1] ?? '');
      const expected = new Set([post.url, ...[...neighboursOf(post.id)].map((id) => byId.get(id)?.url)]);
      expect(new Set(hrefs), post.url).toEqual(expected);
      for (const href of hrefs) {
        expect(published.has(href) || ghosts.has(href), href).toBe(true);
      }
    }
  });
});

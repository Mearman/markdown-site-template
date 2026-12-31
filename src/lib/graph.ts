import { ancestorsOf } from './hierarchy';
import { docId } from './analyse';
import { buildUrlSubgraphs, stripSubgraphPrefix, urlLabel } from './external';
import type { UrlSubgraph } from './external';
import type { Analysis, Edge } from './analyse';
import { urlFor } from './paths';
import { isListed, isTopic, isUnlisted } from './model';
import type { Model } from './model';
import { topicName } from './title-case';
import type { NodeKind } from './graph-kinds';

export type GraphSubgraph = UrlSubgraph;

export interface GraphNode {
  readonly id: string;
  readonly kind: NodeKind;
  readonly label: string;
  /* Site path for published content and a ghost's own address, the GitHub URL for a repo and the page or URL prefix for an external node. */
  readonly url: string;
  /* `YYYY-MM-DD` for posts, which orders the timeline layout. */
  readonly date?: string;
}

export interface Graph {
  readonly edges: readonly Edge[];
  readonly nodes: readonly GraphNode[];
  readonly subgraphs: readonly GraphSubgraph[];
}

function labelOf(slug: string): string {
  return slug.split('/').at(-1)?.replaceAll('-', ' ') ?? slug;
}

/* A ghost stands where a page will be, so it links to that page's address, which shows it as not written yet. */
function ghostUrl(id: string): string {
  const cut = id.indexOf(':');
  const kind = id.slice(0, cut);
  if (kind !== 'page' && kind !== 'post' && kind !== 'repo' && kind !== 'topic') {
    throw new Error(`unknown ghost kind in ${id}`);
  }

  return urlFor(kind, id.slice(cut + 1));
}

/* A ghost's label comes from its slug; a topic ghost is named like every other topic. */
function ghostLabel(id: string): string {
  const slug = id.slice(id.indexOf(':') + 1);

  return id.startsWith('topic:') ? topicName(slug) : labelOf(slug);
}

/**
 * Builds the graph node standing in for an unpublished or unwritten link target.
 * @param id - The target's document or topic id, such as `post:draft`.
 * @returns The ghost node at the target's own URL.
 */
export function ghostNode(id: string): GraphNode {
  return { id: `ghost:${id}`, kind: 'ghost', label: ghostLabel(id), url: ghostUrl(id) };
}

/**
 * The external pages the listed published documents link to, and the repository node a link to a repository's own page stands for, so one repository is never two nodes.
 * @param analysis - The resolved references from `analyse`.
 * @param listedIds - The ids of the listed published documents.
 * @returns The distinct page URLs that need a node and a title, and the repository id of a URL that is a repository's page.
 */
export function externalLinks(analysis: Analysis, listedIds: ReadonlySet<string>): { readonly linked: readonly string[]; readonly repoOf: (url: string) => string | undefined } {
  const repoIds = new Set(analysis.edges.filter((edge) => edge.kind === 'repo' && listedIds.has(edge.from)).map((edge) => edge.to));
  const repoOf = (url: string): string | undefined => {
    const id = /^https:\/\/github\.com\/([^/]+\/[^/]+)$/u.exec(url)?.[1];

    return id !== undefined && repoIds.has(`repo:${id}`) ? `repo:${id}` : undefined;
  };
  const linked = new Set(
    analysis.edges
      .filter((edge) => edge.kind === 'external' && listedIds.has(edge.from))
      .map((edge) => edge.to.slice('external:'.length))
      .filter((url) => repoOf(url) === undefined),
  );

  return { linked: [...linked].sort(), repoOf };
}

/**
 * Builds the listed published graph. Unpublished and missing targets appear only as ghosts carrying a slug-derived label, with edges from listed referrers alone, so no draft or unlisted title, tag or link structure is visible.
 * @param model - The content model.
 * @param analysis - The resolved references from `analyse`.
 * @param titles - The real title of every external page the site links to, by normalised URL.
 * @returns Nodes and edges, each edge once, both sorted for stable output.
 */
export function buildGraph(model: Model, analysis: Analysis, titles: ReadonlyMap<string, string>): Graph {
  const nodes = new Map<string, GraphNode>();
  const listedIds = new Set<string>();
  const unlistedIds = new Set<string>();
  for (const doc of model.docs) {
    if (isListed(doc) && (doc.kind === 'post' || doc.kind === 'page')) {
      nodes.set(docId(doc), { ...(doc.date === undefined ? {} : { date: doc.date }), id: docId(doc), kind: doc.kind, label: doc.title, url: doc.url });
      listedIds.add(docId(doc));
    } else if (isUnlisted(doc)) {
      unlistedIds.add(docId(doc));
    }
  }
  const ghostIds = new Set(analysis.ghosts.map((g) => g.id));
  /* Analysis names every tag `tag:<path>`; a tag with a listed topic page is drawn as that topic, so a name is one node of one kind. */
  const named = (id: string): string => (id.startsWith('tag:') && isTopic(model, id.slice('tag:'.length)) ? `topic:${id.slice('tag:'.length)}` : id);
  const edges: Edge[] = [];
  const addGhost = (id: string): string => {
    const node = ghostNode(id);
    if (!nodes.has(node.id)) {
      nodes.set(node.id, node);
    }

    return node.id;
  };
  const addNamed = (id: string): void => {
    const cut = id.indexOf(':');
    const kind = id.slice(0, cut);
    const slug = id.slice(cut + 1);
    if (nodes.has(id)) {
      return;
    }
    if (kind === 'topic') {
      const topic = model.topics.get(slug);
      nodes.set(id, { id, kind: 'topic', label: topicName(slug, topic?.title), url: `/topics/${slug}/` });
    } else if (kind === 'tag') {
      nodes.set(id, { id, kind: 'tag', label: labelOf(slug), url: `/tags/${slug}/` });
    } else if (kind === 'repo') {
      nodes.set(id, { id, kind: 'repo', label: slug, url: `https://github.com/${slug}` });
    }
  };

  const resolve = (id: string): string => {
    if (ghostIds.has(id)) {
      return addGhost(id);
    }
    addNamed(id);

    return id;
  };
  /* A topic or tag has a listing page only when a listed document carries it or one of its descendants, or a listed topic page exists for it. A parent edge from anything else would draw a node with no page, and name a draft's or unlisted page's tag. */
  const live = new Set<string>();
  const keepAlive = (path: string): void => {
    for (const each of [path, ...ancestorsOf(path)]) {
      live.add(named(`tag:${each}`));
    }
  };
  for (const edge of analysis.edges) {
    if (edge.kind === 'tag' && listedIds.has(edge.from)) {
      keepAlive(edge.to.slice('tag:'.length));
    }
  }
  for (const topic of model.topics.values()) {
    if (isListed(topic)) {
      keepAlive(topic.slug);
    }
  }
  const { linked, repoOf } = externalLinks(analysis, listedIds);
  for (const url of linked) {
    const id = `external:${url}`;
    nodes.set(id, { id, kind: 'external', label: titles.get(url) ?? urlLabel(url), url });
  }
  for (const edge of analysis.edges) {
    const isNamed = edge.kind === 'tag' || edge.kind === 'parent';
    let from = edge.kind === 'parent' ? named(edge.from) : edge.from;
    let to = isNamed ? named(edge.to) : edge.to;
    if (edge.kind === 'parent' ? !live.has(from) : !listedIds.has(from)) {
      continue;
    }
    if (edge.kind === 'link') {
      if (unlistedIds.has(to)) {
        continue;
      }
      to = listedIds.has(to) ? to : addGhost(to);
    } else if (edge.kind === 'external') {
      to = repoOf(to.slice('external:'.length)) ?? to;
      addNamed(to);
    } else {
      to = resolve(to);
      if (edge.kind === 'parent') {
        from = resolve(from);
      }
    }
    edges.push({ from, kind: edge.kind, to });
  }
  /* A ghost is drawn only when a listed page references it; a target named only by a draft or unlisted page stays invisible. */
  for (const ghost of analysis.ghosts) {
    if (ghost.referrers.some((referrer) => listedIds.has(referrer))) {
      addGhost(ghost.id);
    }
  }
  for (const node of [...nodes.values()]) {
    if (node.kind === 'topic' || node.kind === 'tag') {
      const slug = node.id.slice(node.id.indexOf(':') + 1);
      for (const ancestor of ancestorsOf(slug)) {
        addNamed(named(`tag:${ancestor}`));
      }
    }
  }

  /* Group external pages and GitHub repositories by URL host and path prefix into nested subgraphs. */
  const subgraphs = buildUrlSubgraphs([...nodes.values()].filter((node) => node.kind === 'external' || node.kind === 'repo').map((node) => ({ id: node.id, url: node.url })));
  const subgraphById = new Map(subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
  const chainOf = (subgraphId: string): readonly string[] => {
    const labels: string[] = [];
    let current = subgraphById.get(subgraphId);
    while (current !== undefined && labels.length < subgraphs.length) {
      labels.unshift(current.label);
      current = current.parent === undefined ? undefined : subgraphById.get(current.parent);
    }

    return labels;
  };
  const enclosingLabels = new Map<string, readonly string[]>();
  for (const subgraph of subgraphs) {
    const fullChain = chainOf(subgraph.id);
    for (const nodeId of subgraph.nodes) {
      enclosingLabels.set(nodeId, fullChain);
    }
  }
  for (const [id, node] of nodes) {
    if (node.kind === 'repo' || node.kind === 'external') {
      const chain = enclosingLabels.get(id);
      if (chain !== undefined) {
        const label = stripSubgraphPrefix(node.label, chain);
        if (label !== node.label) {
          nodes.set(id, { ...node, label });
        }
      }
    }
  }

  /* A page that links to one target several times still has one edge to it, so a drawing keys each edge uniquely. */
  const distinct = new Map(edges.map((edge) => [`${edge.from}>${edge.to}>${edge.kind}`, edge]));

  return {
    edges: [...distinct.values()].sort((a, b) => `${a.from}|${a.to}`.localeCompare(`${b.from}|${b.to}`)),
    nodes: [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
    subgraphs,
  };
}

/**
 * The local graph of a node: everything within `depth` undirected steps.
 * @param graph - The full graph.
 * @param centre - Id of the centre node.
 * @param depth - Number of steps, at least 1.
 * @returns The reachable node ids including the centre, and the edges among them.
 */
export function neighbourhood(graph: Graph, centre: string, depth: number): { readonly edges: readonly Edge[]; readonly ids: ReadonlySet<string> } {
  let frontier = new Set([centre]);
  const seen = new Set([centre]);
  for (let step = 0; step < depth; step += 1) {
    const next = new Set<string>();
    for (const edge of graph.edges) {
      for (const [a, b] of [[edge.from, edge.to], [edge.to, edge.from]] as const) {
        if (frontier.has(a) && !seen.has(b)) {
          next.add(b);
        }
      }
    }
    for (const id of next) {
      seen.add(id);
    }
    frontier = next;
  }

  return { edges: graph.edges.filter((e) => seen.has(e.from) && seen.has(e.to)), ids: seen };
}

import { neighbourhood } from './graph';
import type { Graph } from './graph';

/* Pure and free of Node imports, like the rest of the graph model, so it can run wherever the graph is. */

/**
 * The part of the site graph a page's own panel draws: the page and everything within `depth` steps of it, through its outgoing links, its backlinks and its topics, tags and repositories. External pages are left out, since the page's prose already links to each one and their URL hierarchy would outnumber everything else. The graph's own rules about drafts carry over unchanged: a draft appears only as the ghost any unwritten page is, and nothing a draft links to or carries is in the graph at all.
 * @param graph - The published site graph from `buildGraph`.
 * @param centre - The page's node id.
 * @param depth - Number of steps from the page, at least 1.
 * @returns The nodes and edges among them, with no self-link, both in the graph's order; undefined when the page has no neighbour, so a page with nothing to show carries no panel.
 */
export function localGraph(graph: Graph, centre: string, depth = 1): Graph | undefined {
  /* Without their edges no external node is reachable, so none is in the neighbourhood's ids. */
  const internal: Graph = { edges: graph.edges.filter((edge) => !edge.from.startsWith('external:') && !edge.to.startsWith('external:')), nodes: graph.nodes, subgraphs: [] };
  const { edges, ids } = neighbourhood(internal, centre, depth);
  if (ids.size <= 1) {
    return undefined;
  }
  const nodes = graph.nodes
    .filter((node) => ids.has(node.id))
    .map((node) => (node.kind === 'repo' ? { ...node, label: node.id.slice('repo:'.length) } : node));

  return { edges: edges.filter((edge) => edge.from !== edge.to), nodes, subgraphs: [] };
}

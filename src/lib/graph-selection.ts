/* What a selection on the site map picks out: the selected node or edge and everything it connects to. Pure, so the viewer, its tests and the descriptions read by assistive technology agree on what a selection relates. */

/** A selected node or edge, by its id: a node's id, or an edge's key `from>to`. */
export type Selected = { readonly kind: 'edge'; readonly id: string } | { readonly kind: 'node'; readonly id: string };

/** An edge as a selection sees it: its key and its two ends. */
export interface SelectableEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

/** The nodes and edges a selection relates, the selected item included. */
export interface Related {
  readonly nodes: ReadonlySet<string>;
  readonly edges: ReadonlySet<string>;
}

/** A subgraph as a selection sees it: its id and direct children. */
export interface SelectableSubgraph {
  readonly id: string;
  readonly node?: string;
  readonly nodes: readonly string[];
  readonly subgraphs: readonly string[];
}

/**
 * Everything a selection connects to: for a node, the node, every edge at it and the node at the other end of each; for an edge, the edge and its two ends.
 * @param selected - The selected node or edge.
 * @param edges - Every edge of the drawing.
 * @returns The related nodes and edges.
 * @throws Error - when the selected edge is not one of `edges`.
 */
export function relatedTo(selected: Selected, edges: readonly SelectableEdge[]): Related {
  if (selected.kind === 'edge') {
    const edge = edges.find((candidate) => candidate.id === selected.id);
    if (edge === undefined) {
      throw new Error(`the selected edge ${selected.id} is not in the drawing`);
    }

    return { edges: new Set([edge.id]), nodes: new Set([edge.from, edge.to]) };
  }
  const touching = edges.filter((edge) => edge.from === selected.id || edge.to === selected.id);

  return { edges: new Set(touching.map((edge) => edge.id)), nodes: new Set([selected.id, ...touching.map((edge) => (edge.from === selected.id ? edge.to : edge.from))]) };
}

/**
 * The subgraphs that contain at least one related node (directly, as a merged subgraph-node, or through a nested subgraph).
 * @param relatedNodes - The related node ids from `relatedTo`.
 * @param subgraphs - All subgraphs in the drawing.
 * @returns The ids of related subgraphs.
 */
export function relatedSubgraphs(relatedNodes: ReadonlySet<string>, subgraphs: readonly SelectableSubgraph[]): ReadonlySet<string> {
  const byId = new Map(subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const hasRelated = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) {
      return known;
    }
    if (visiting.has(id)) {
      return false;
    }
    visiting.add(id);
    const subgraph = byId.get(id);
    const result = subgraph !== undefined && ((subgraph.node !== undefined && relatedNodes.has(subgraph.node)) || subgraph.nodes.some((nodeId) => relatedNodes.has(nodeId)) || subgraph.subgraphs.some(hasRelated));
    visiting.delete(id);
    memo.set(id, result);

    return result;
  };

  return new Set(subgraphs.filter((subgraph) => hasRelated(subgraph.id)).map((subgraph) => subgraph.id));
}

/**
 * The nodes a node is linked to, each with the edge that links them, in the order of the other node's name.
 * @param id - The node.
 * @param edges - Every edge of the drawing.
 * @param nameOf - A node's name as a reader sees it.
 * @returns One entry per edge at the node.
 */
export function neighboursOf(id: string, edges: readonly SelectableEdge[], nameOf: (node: string) => string): readonly { readonly edge: string; readonly node: string }[] {
  return edges
    .filter((edge) => edge.from === id || edge.to === id)
    .map((edge) => ({ edge: edge.id, node: edge.from === id ? edge.to : edge.from }))
    .sort((a, b) => nameOf(a.node).localeCompare(nameOf(b.node), 'en-GB'));
}

/**
 * What a node connects to, as a sentence for its accessible description.
 * @param id - The node.
 * @param edges - Every edge of the drawing.
 * @param nameOf - A node's name as a reader sees it.
 * @returns "Linked to" and the names of the nodes it is linked to, or that it is linked to nothing.
 */
export function describeNode(id: string, edges: readonly SelectableEdge[], nameOf: (node: string) => string): string {
  const names = neighboursOf(id, edges, nameOf).map((neighbour) => nameOf(neighbour.node));

  return names.length === 0 ? 'Linked to nothing else on the map.' : `Linked to ${String(names.length)}: ${names.join('; ')}.`;
}

/**
 * What an edge connects, as a name for it.
 * @param edge - The edge.
 * @param nameOf - A node's name as a reader sees it.
 * @returns "Link between" and the names of its two ends.
 */
export function describeEdge(edge: SelectableEdge, nameOf: (node: string) => string): string {
  return `Link between ${nameOf(edge.from)} and ${nameOf(edge.to)}`;
}

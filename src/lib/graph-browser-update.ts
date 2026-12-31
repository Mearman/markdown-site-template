import * as z from 'zod/mini';

import type { Graph } from './graph';
import { layoutInBrowser } from './graph-browser';
import { saveLayout } from './graph-browser-cache';
import type { GraphStore } from './graph-browser-cache';
import { drawingOf, routingOf } from './graph-drawing-view';
import type { GraphDrawing } from './graph-drawing-view';
import { NODE_KINDS } from './graph-kinds';
import { edgeKey, pairKey } from './graph-route-check';

export interface GraphRequest {
  readonly drawing: GraphDrawing;
  readonly modified: number;
}

export interface GraphReply {
  readonly drawing?: GraphDrawing | undefined;
  readonly error?: string;
  readonly modified?: number;
}

/* Only public graph data can supply link targets. In particular, never
   promote an address or a label from persistent storage into the SVG. */
const address = z.string().check(z.refine((value) => /^(?:\/(?![\\/])|https?:\/\/)/u.test(value) && !/[\s\\]/u.test(value)));
const item = z.object({ id: z.string().check(z.minLength(1)), label: z.string(), url: address });
const publicGraph: z.ZodMiniType<Graph> = z.object({
  edges: z.array(z.object({ from: z.string(), kind: z.enum(['external', 'link', 'parent', 'repo', 'tag']), to: z.string() })),
  nodes: z.array(z.extend(item, { kind: z.enum(NODE_KINDS) })),
  subgraphs: z.array(z.extend(item, { node: z.exactOptional(z.string()), nodes: z.array(z.string()), parent: z.exactOptional(z.string()), subgraphs: z.array(z.string()) })),
});

function unchanged(graph: Graph, drawing: GraphDrawing): boolean {
  if (graph.nodes.length !== drawing.nodes.length || graph.subgraphs.length !== drawing.subgraphs.length) {
    return false;
  }
  const nodes = new Map(drawing.nodes.map((node) => [node.id, node]));
  const groups = new Map(drawing.subgraphs.map((group) => [group.id, group]));
  const pairs = new Map<string, string>();
  for (const edge of graph.edges) {
    const pair = pairKey(edge);
    if (!pairs.has(pair)) {
      pairs.set(pair, edgeKey(edge));
    }
  }

  return graph.nodes.every(({ id, kind, label, url }) => {
    const current = nodes.get(id);

    return current?.kind === kind && current.label === label && current.url === url;
  }) && graph.subgraphs.every(({ id, label, node, nodes: children, parent, subgraphs, url }) => {
    const current = groups.get(id);

    return current?.label === label && current.url === url && current.node === node && current.parent === parent
      && JSON.stringify(current.nodes) === JSON.stringify(children) && JSON.stringify(current.subgraphs) === JSON.stringify(subgraphs);
  }) && pairs.size === drawing.edges.length && drawing.edges.every((edge) => pairs.get(pairKey(edge)) === edgeKey(edge));
}

/**
 * Check for a new publication after the static map is already usable. If the
 * two public resources agree, keep the DOM and save the build's placement.
 * @param request - The original drawing and page modification date.
 * @param response - Same-origin response from the site's public graph.
 * @param store - Optional persistent geometry cache.
 * @returns A replacement only when the graph has changed.
 */
export async function updateGraph(request: GraphRequest, response: Response, store: GraphStore | undefined): Promise<GraphDrawing | undefined> {
  const modified = response.headers.get('last-modified');
  if (!response.ok || (modified !== null && Date.parse(modified) < request.modified)) {
    return undefined;
  }
  const graph = publicGraph.parse(await response.json());
  if (unchanged(graph, request.drawing)) {
    if (store) {
      await saveLayout(store, 'complete', routingOf(request.drawing));
    }

    return undefined;
  }
  const result = await layoutInBrowser(graph, { seed: routingOf(request.drawing), store });

  return drawingOf(graph, result.geometry);
}

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { SUBGRAPH_HEADER_HEIGHT, headerWidthOf } from '../../src/lib/graph-compound';

import { routeProblemOf } from '../../src/lib/graph-drawing';
import { HOP_RADIUS } from '../../src/lib/graph-hops';
import { NODE_SIZES } from '../../src/lib/graph-label';
import { detourBound } from '../../src/lib/graph-route';
import { GRID_PITCH } from '../../src/lib/graph-route-grid';
import { NODE_CLEARANCE, bendDegrees, boxOf, checkRoutes, checkSharedGrid, checkSubgraphs, countCrossings, isOctilinear, polylineLength, segmentsOf, simplify } from '../../src/lib/graph-route-check';
import { getSite } from '../../src/lib/site';
import type { RouteNode, RouteSubgraph, RoutedEdge } from '../../src/lib/graph-route-check';
import type { Point } from '../../src/lib/routing';
import { outerSvg } from '../support/built-svg';

/* Reads the routed graph back out of the built /graph/ page and runs the routing checker over every edge the page draws. */

const html = readFileSync(join(process.cwd(), 'out', 'graph', 'index.html'), 'utf8');
const drawing = outerSvg(html, 'aria-label="Map of the site');

function attribute(tag: string, name: string): string {
  const value = new RegExp(`\\s${name}="([^"]*)"`, 'u').exec(tag)?.[1];
  if (value === undefined) {
    throw new Error(`no ${name} in ${tag}`);
  }

  return value;
}

/* Slack for coordinates printed in decimal. */
const TOUCH = 1e-6;

/* The points of an SVG path written as `M x y L x y ...`. */
const pointsOf = (data: string): readonly Point[] => [...data.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/gu)].map((step) => ({ x: Number(step[1]), y: Number(step[2]) }));

/* An edge's path data without its hops: each hop is a line to where its arc starts and the arc to where it ends, both on the straight segment it jumps along, so dropping them leaves the routed polyline. */
const withoutHops = (data: string): string => data.replaceAll(/L-?[\d.]+ -?[\d.]+A[\d.]+ [\d.]+ 0 0 [01] -?[\d.]+ -?[\d.]+/gu, '');

/* The box the router kept clear for a node: the bounding box of its body's outline, which touches all four of its sides. */
function boxOfBody(id: string, outline: readonly Point[]): RouteNode {
  const xs = outline.map((point) => point.x);
  const ys = outline.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;

  return { height, id, width, x: left + width / 2, y: top + height / 2 };
}

/* Where the router ended an edge whose drawn end the drawing carried on to its body's outline: the drawn end's segment traced back to where it crosses the body's bounding box, on a grid vertex, so a whole number. */
function routedEnd(end: Point, before: Point, box: RouteNode): Point {
  const back = { x: before.x - end.x, y: before.y - end.y };
  const sides = { x: back.x < 0 ? box.x - box.width / 2 : box.x + box.width / 2, y: back.y < 0 ? box.y - box.height / 2 : box.y + box.height / 2 };
  const shares = [back.x === 0 ? Number.POSITIVE_INFINITY : (sides.x - end.x) / back.x, back.y === 0 ? Number.POSITIVE_INFINITY : (sides.y - end.y) / back.y];
  const share = Math.max(0, Math.min(...shares));

  return { x: Math.round(end.x + share * back.x), y: Math.round(end.y + share * back.y) };
}

/* The nodes and routed edges of one drawing, read from its SVG: each node's box from its body's outline inside its data-node link, each edge from its path's data and ends, both raw on the body outlines and traced back to the boxes the router ended it on (`routedEnd`). */
function drawingOf(svg: string): { readonly edges: readonly RoutedEdge[]; readonly nodes: readonly RouteNode[]; readonly rawEdges: readonly RoutedEdge[] } {
  const nodes = [...svg.matchAll(/(<a\b[^>]*data-node="[^"]*"[^>]*>)[\s\S]*?(<path\b[^>]*data-body="[^"]*"[^>]*>)/gu)].map((match) => boxOfBody(attribute(match[1] ?? '', 'data-node'), pointsOf(attribute(match[2] ?? '', 'd'))));
  const boxes = new Map(nodes.map((node) => [node.id, node] as const));
  const nodeBoxOf = (id: string): RouteNode => {
    const box = boxes.get(id);
    if (box === undefined) {
      throw new Error(`an edge ends at ${id}, which the drawing has no body for`);
    }

    return box;
  };
  const parsed = [...svg.matchAll(/<path\b[^>]*data-from="[^"]*"[^>]*>/gu)].map((match) => {
    const from = attribute(match[0], 'data-from');
    const to = attribute(match[0], 'data-to');
    const points = pointsOf(withoutHops(attribute(match[0], 'd')));
    const [start, second] = points;
    const [last, penultimate] = [...points].reverse();
    if (start === undefined || second === undefined || last === undefined || penultimate === undefined) {
      throw new Error(`the edge from ${from} to ${to} has fewer than two points`);
    }

    return {
      raw: { from, points, to },
      routed: { from, points: [routedEnd(start, second, nodeBoxOf(from)), ...points.slice(1, -1), routedEnd(last, penultimate, nodeBoxOf(to))], to },
    };
  });

  return {
    edges: parsed.map((entry) => entry.routed),
    nodes,
    rawEdges: parsed.map((entry) => entry.raw),
  };
}

const { edges, nodes, rawEdges } = drawingOf(drawing);

const entities: Readonly<Record<string, string>> = { '&#x27;': "'", '&amp;': '&', '&gt;': '>', '&lt;': '<', '&quot;': '"' };
const decode = (text: string): string => text.replaceAll(/&(?:amp|lt|gt|quot|#x27);/gu, (entity) => entities[entity] ?? entity);

const subgraphMetaSchema = z.object({
  subgraphs: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      node: z.string().exactOptional(),
      nodes: z.array(z.string()),
      parent: z.string().exactOptional(),
      subgraphs: z.array(z.string()),
    }),
  ),
});

function subgraphsOf(svg: string): readonly RouteSubgraph[] {
  const metadata = subgraphMetaSchema.parse(JSON.parse(readFileSync(join(process.cwd(), 'out', 'graph.json'), 'utf8')));
  const metaById = new Map(metadata.subgraphs.map((item) => [item.id, item] as const));

  return [...svg.matchAll(/<g\b([^>]*\sdata-subgraph="[^"]*"[^>]*)>[\s\S]*?(<(?:rect|path)\b[^>]*\sdata-subgraph-box=""[^>]*>)/gu)].map((match) => {
    const id = decode(attribute(match[1] ?? '', 'data-subgraph'));
    const boxTag = match[2] ?? '';
    const meta = metaById.get(id);
    if (meta === undefined) {
      throw new Error(`subgraph ${id} is missing from out/graph.json`);
    }
    const rectBox = boxTag.startsWith('<rect')
      ? {
          height: Number(attribute(boxTag, 'height')),
          width: Number(attribute(boxTag, 'width')),
          x: Number(attribute(boxTag, 'x')) + Number(attribute(boxTag, 'width')) / 2,
          y: Number(attribute(boxTag, 'y')) + Number(attribute(boxTag, 'height')) / 2,
        }
      : boxOfBody(id, pointsOf(attribute(boxTag, 'd')));

    return {
      headerHeight: SUBGRAPH_HEADER_HEIGHT,
      headerWidth: headerWidthOf(meta.label),
      height: rectBox.height,
      id,
      ...(meta.node === undefined ? {} : { node: meta.node }),
      nodes: meta.nodes,
      ...(meta.parent === undefined ? {} : { parent: meta.parent }),
      subgraphs: meta.subgraphs,
      width: rectBox.width,
      x: rectBox.x,
      y: rectBox.y,
    };
  });
}

const subgraphs = subgraphsOf(drawing);

/* The drawing problem the site graph poses, laid out again from the content: its unrefined candidate layouts are the baseline the drawn routes must beat. Built once while the file loads, since three force layouts of the whole site outrun a single test's time limit on a slow runner. */
const { graph } = getSite();
const problem = routeProblemOf(graph);

/* The edges longer than `detourBound` allows, each named with its length and bound. */
function overBound(placed: readonly RouteNode[], routed: readonly RoutedEdge[], groups: readonly RouteSubgraph[]): string[] {
  const at = new Map(placed.map((node) => [node.id, node]));

  return routed.flatMap((edge) => {
    const a = at.get(edge.from);
    const b = at.get(edge.to);
    if (a === undefined || b === undefined) {
      return [`${edge.from}>${edge.to} names a node the drawing lacks`];
    }
    const length = polylineLength(edge.points);
    const bound = detourBound(a, b, groups);

    return length > bound + TOUCH ? [`${edge.from}>${edge.to} is ${String(length)} against ${String(bound)}`] : [];
  });
}

/* The largest turn an edge may make at a bend, in degrees: one octant. */
const LARGEST_BEND = 45;

/* Every bend of an edge drawn sharper than one octant, named with the edge and its angle, from the points of the drawn path. */
function sharpBends(routed: readonly RoutedEdge[]): string[] {
  return routed.flatMap((edge) => bendDegrees(edge.points).filter((degrees) => degrees > LARGEST_BEND).map((degrees) => `${edge.from}>${edge.to} bends through ${String(degrees)} degrees`));
}

/* Every built page's local graph panel, by file. */
function htmlFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const at = join(directory, entry.name);
    if (entry.isDirectory()) {
      return htmlFiles(at);
    }

    return entry.name.endsWith('.html') ? [at] : [];
  });
}

const panels = htmlFiles(join(process.cwd(), 'out')).flatMap((file) => {
  const panel = /<figure\b[^>]*data-local-graph[\s\S]*?<\/figure>/u.exec(readFileSync(file, 'utf8'))?.[0];

  return panel === undefined ? [] : [{ file, ...drawingOf(panel) }];
});

describe('the routed edges of the built graph page', () => {
  it('draws every node and every edge with the ids the checker needs', () => {
    const ids = new Set(nodes.map((node) => node.id));

    expect(nodes.length).toBeGreaterThan(0);
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.flatMap((edge) => [edge.from, edge.to]).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('uses the same fixed body dimensions per kind on the site map and in every article panel', () => {
    const sizes = new Map(graph.nodes.map(({ id, kind }) => [id, NODE_SIZES[kind]]));
    for (const node of [...nodes, ...panels.flatMap((panel) => panel.nodes)]) {
      expect({ height: node.height, width: node.width }, node.id).toEqual(sizes.get(decode(node.id)));
    }
  });

  it('draws every segment of every edge horizontal, vertical or at 45 degrees', () => {
    expect(edges.flatMap((edge) => segmentsOf(edge.points).filter(([a, b]) => !isOctilinear(a, b)))).toEqual([]);
  });

  it('breaks no routing invariant on any edge: no edge meets a node it does not end at, and tracks keep their clearance', () => {
    expect(checkSubgraphs(nodes, subgraphs)).toEqual([]);
    expect(checkRoutes(nodes, edges, subgraphs)).toEqual([]);
  });

  it('keeps every edge within its detour bound of its octilinear distance between boxes', () => {
    expect(overBound(nodes, edges, subgraphs)).toEqual([]);
  });

  it('turns every bend of every edge through 45 degrees, never 90, 135 or 180', () => {
    expect(sharpBends(edges)).toEqual([]);
  });

  it('crosses no more often than straight lines between the centres of the same placement, or of any unrefined force layout the stage started from', () => {
    const straightBetween = (centres: readonly RouteNode[]): number => {
      const at = new Map(centres.map((node) => [node.id, { x: node.x, y: node.y }]));

      return countCrossings(edges.map((edge) => [at.get(edge.from), at.get(edge.to)].filter((point) => point !== undefined)));
    };
    const routed = countCrossings(edges.map((edge) => edge.points));

    expect(new Set(problem.edges.map((edge) => [edge.from, edge.to].sort().join('>')))).toEqual(new Set(edges.map((edge) => [edge.from, edge.to].sort().join('>'))));
    expect(routed).toBeLessThanOrEqual(straightBetween(nodes));
    expect(problem.candidates.filter((candidate) => routed > straightBetween(candidate.nodes))).toEqual([]);
  });
});

describe('the routed edges of every local graph panel', () => {
  it('breaks no routing invariant on any edge of any panel', () => {
    expect(panels.flatMap((panel) => checkRoutes(panel.nodes, panel.edges).map((violation) => `${panel.file}: ${violation.edge} ${violation.detail}`))).toEqual([]);
  });

  it('turns every bend of every edge of every panel through 45 degrees, never 90, 135 or 180', () => {
    expect(panels.flatMap((panel) => sharpBends(panel.edges).map((bend) => `${panel.file}: ${bend}`))).toEqual([]);
  });

  it('keeps every edge of every panel within its detour bound', () => {
    expect(panels.flatMap((panel) => overBound(panel.nodes, panel.edges, []).map((edge) => `${panel.file}: ${edge}`))).toEqual([]);
  });
});

/* Every port two or more edge ends share, named with the node and the ends there: one end to a port keeps the ends on each side apart. */
function sharedPorts(routed: readonly RoutedEdge[]): string[] {
  const ends = new Map<string, string[]>();
  for (const edge of routed) {
    for (const [id, end] of [[edge.from, edge.points[0]], [edge.to, edge.points.at(-1)]] as const) {
      if (end === undefined) {
        throw new Error(`the edge ${edge.from}>${edge.to} has no points`);
      }
      const key = `${id} at ${String(end.x)}, ${String(end.y)}`;
      ends.set(key, [...(ends.get(key) ?? []), `${edge.from}>${edge.to}`]);
    }
  }

  return [...ends].filter(([, sharing]) => sharing.length > 1).map(([key, sharing]) => `${key}: ${sharing.join(', ')}`);
}

/* The hops an edge's path data draws, each as the centre of its arc: the midpoint of the line's end before the arc and the arc's end. */
function hopCentres(data: string): readonly Point[] {
  return [...data.matchAll(/L(-?[\d.]+) (-?[\d.]+)A[\d.]+ [\d.]+ 0 0 [01] (-?[\d.]+) (-?[\d.]+)/gu)].map((match) => ({ x: (Number(match[1]) + Number(match[3])) / 2, y: (Number(match[2]) + Number(match[4])) / 2 }));
}

/* Where two different edges' segments cross at a point inside both. */
function crossingPoints(routed: readonly RoutedEdge[]): readonly Point[] {
  const segments = routed.flatMap((edge, index) => segmentsOf(simplify(edge.points)).map(([a, b]) => ({ a, b, index })));
  const found: Point[] = [];
  for (const [at, one] of segments.entries()) {
    for (const two of segments.slice(at + 1)) {
      const r = { x: one.b.x - one.a.x, y: one.b.y - one.a.y };
      const q = { x: two.b.x - two.a.x, y: two.b.y - two.a.y };
      const denominator = r.x * q.y - r.y * q.x;
      if (one.index === two.index || Math.abs(denominator) < TOUCH) {
        continue;
      }
      const t = ((two.a.x - one.a.x) * q.y - (two.a.y - one.a.y) * q.x) / denominator;
      const u = ((two.a.x - one.a.x) * r.y - (two.a.y - one.a.y) * r.x) / denominator;
      if (t > TOUCH && t < 1 - TOUCH && u > TOUCH && u < 1 - TOUCH) {
        found.push({ x: one.a.x + t * r.x, y: one.a.y + t * r.y });
      }
    }
  }

  return found;
}

/* Node ids whose bounding box sides do not all lie on multiples of `GRID_PITCH`. */
function offGridBoxes(placed: readonly RouteNode[]): string[] {
  return placed.flatMap((node) => {
    const rect = boxOf(node);
    const sides = [rect.left, rect.right, rect.top, rect.bottom];

    return sides.every((value) => Math.abs(value - Math.round(value / GRID_PITCH) * GRID_PITCH) < TOUCH) ? [] : [node.id];
  });
}

/* Raw SVG edges whose first or last segment is not strictly perpendicular to and interior to the bounding-box face it connects to. */
function nonPerpendicularRawEnds(placed: readonly RouteNode[], raw: readonly RoutedEdge[]): string[] {
  const boxes = new Map(placed.map((node) => [node.id, node] as const));
  const bad: string[] = [];
  for (const edge of raw) {
    const simple = simplify(edge.points);
    const [start, second] = simple;
    const [last, penultimate] = [...simple].reverse();
    if (start === undefined || second === undefined || last === undefined || penultimate === undefined) {
      bad.push(`${edge.from}>${edge.to}: fewer than two points`);
      continue;
    }
    for (const [id, tip, next] of [
      [edge.from, start, second],
      [edge.to, last, penultimate],
    ] as const) {
      const node = boxes.get(id);
      if (node === undefined) {
        bad.push(`${edge.from}>${edge.to}: unknown ${id}`);
        continue;
      }
      const port = routedEnd(tip, next, node);
      const rect = boxOf(node);
      const dx = next.x - tip.x;
      const dy = next.y - tip.y;
      const ok =
        (Math.abs(port.x - rect.left) < TOUCH && port.y > rect.top + TOUCH && port.y < rect.bottom - TOUCH && dx < -TOUCH && Math.abs(dy) < TOUCH) ||
        (Math.abs(port.x - rect.right) < TOUCH && port.y > rect.top + TOUCH && port.y < rect.bottom - TOUCH && dx > TOUCH && Math.abs(dy) < TOUCH) ||
        (Math.abs(port.y - rect.top) < TOUCH && port.x > rect.left + TOUCH && port.x < rect.right - TOUCH && dy < -TOUCH && Math.abs(dx) < TOUCH) ||
        (Math.abs(port.y - rect.bottom) < TOUCH && port.x > rect.left + TOUCH && port.x < rect.right - TOUCH && dy > TOUCH && Math.abs(dx) < TOUCH);
      if (!ok) {
        bad.push(`${edge.from}>${edge.to} at ${id} (${String(tip.x)}, ${String(tip.y)}) -> (${String(next.x)}, ${String(next.y)})`);
      }
    }
  }

  return bad;
}

/* How far a hop centre drawn to a thousandth may sit from the crossing the checker finds. */
const HOP_TOLERANCE = 0.02;
const keyOf = (point: Point): string => `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
const edgeData = [...drawing.matchAll(/<path\b[^>]*data-from="[^"]*"[^>]*>/gu)].map((match) => attribute(match[0], 'd'));

describe('the ports and hops of the built graph page', () => {
  it('gives every edge end a port of its own on its node, so no two ends meet or bunch at one point', () => {
    expect(sharedPorts(edges)).toEqual([]);
  });

  it('leaves and enters every node perpendicular to the face it connects to, never slanted, along a border or at a corner', () => {
    expect(checkRoutes(nodes, edges, subgraphs).filter((violation) => violation.rule === 'port')).toEqual([]);
    expect(panels.flatMap((panel) => checkRoutes(panel.nodes, panel.edges).filter((violation) => violation.rule === 'port'))).toEqual([]);
    expect(nonPerpendicularRawEnds(nodes, rawEdges)).toEqual([]);
    expect(panels.flatMap((panel) => nonPerpendicularRawEnds(panel.nodes, panel.rawEdges).map((detail) => `${panel.file}: ${detail}`))).toEqual([]);
  });

  it('keeps every node box, every routed edge and every drawn SVG edge on the shared octilinear grid, on the map and in every panel', () => {
    expect(offGridBoxes(nodes)).toEqual([]);
    expect(checkSharedGrid(edges, GRID_PITCH)).toEqual([]);
    expect(checkSharedGrid(rawEdges, GRID_PITCH, { endpointsOnVertices: false })).toEqual([]);
    expect(panels.flatMap((panel) => offGridBoxes(panel.nodes).map((id) => `${panel.file}: ${id}`))).toEqual([]);
    expect(panels.flatMap((panel) => checkSharedGrid(panel.edges, GRID_PITCH).map((violation) => `${panel.file}: ${violation.edge} ${violation.detail}`))).toEqual([]);
    expect(panels.flatMap((panel) => checkSharedGrid(panel.rawEdges, GRID_PITCH, { endpointsOnVertices: false }).map((violation) => `${panel.file}: ${violation.edge} ${violation.detail}`))).toEqual([]);
  });

  it('gives every edge end of every panel a port of its own too', () => {
    expect(panels.flatMap((panel) => sharedPorts(panel.edges).map((port) => `${panel.file}: ${port}`))).toEqual([]);
  });

  it('hops every crossing exactly once, at the crossing', () => {
    const hops = edgeData.flatMap((data) => hopCentres(data)).map(keyOf).sort();

    const wanted = crossingPoints(edges).map(keyOf).sort();

    expect(hops).toHaveLength(wanted.length);
    expect(hops.filter((hop, at) => Math.hypot(...hop.split(',').map(Number).map((value, axis) => value - Number((wanted[at] ?? ',').split(',')[axis]))) > HOP_TOLERANCE)).toEqual([]);
  });

  it('puts no hop on a bend or within the node clearance of any box, its own ends included', () => {
    const bends = new Set(edges.flatMap((edge) => simplify(edge.points).slice(1, -1)).map(keyOf));
    const near = (point: Point): string[] =>
      nodes.flatMap((node) => {
        const dx = Math.max(0, Math.abs(point.x - node.x) - node.width / 2);
        const dy = Math.max(0, Math.abs(point.y - node.y) - node.height / 2);

        return Math.hypot(dx, dy) < NODE_CLEARANCE + HOP_RADIUS - TOUCH ? [`${keyOf(point)} near ${node.id}`] : [];
      });
    const centres = edgeData.flatMap((data) => hopCentres(data));

    expect(centres.filter((centre) => bends.has(keyOf(centre))).map(keyOf)).toEqual([]);
    expect(centres.flatMap(near)).toEqual([]);
  });
});

/* A small flowchart renderer for the subset of mermaid that github.com draws natively, so an article's diagram is plain text in the repository, renders on github.com from the same source, and is drawn on the site as inline SVG with no script and no binary file. Anything outside the subset fails the build instead of being drawn wrongly. */

import { grow, linkKey, routeAround, segmentHitsRect } from '../routing';
import type { Point, Rect } from '../routing';

export type Shape = 'diamond' | 'rect' | 'round';
export type Direction = 'LR' | 'TD';

export interface FlowNode {
  readonly id: string;
  readonly label: string;
  readonly shape: Shape;
}

export interface FlowEdge {
  readonly dashed: boolean;
  readonly from: string;
  readonly label?: string;
  readonly to: string;
}

export interface Flowchart {
  readonly direction: Direction;
  readonly edges: readonly FlowEdge[];
  readonly nodes: readonly FlowNode[];
  readonly title: string;
}

const header = /^(?:flowchart|graph)\s+(LR|RL|TD|TB|BT)$/;
const nodeToken = /^([A-Za-z][\w-]*)(?:\[\[?"?([^\]"]+)"?\]?\]|\(\[([^\])]+)\]\)|\(\(([^)]+)\)\)|\("?([^)"]+)"?\)|\{"?([^}"]+)"?\})?/;
const edgeToken = /^\s*(-->|---|-\.->|==>)\s*(?:\|([^|]*)\|)?\s*/;

function splitStatements(line: string): readonly string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      quoted = !quoted;
    } else if (character === ';' && !quoted) {
      const part = line.slice(start, index).trim();
      if (part !== '') {
        parts.push(part);
      }
      start = index + 1;
    }
  }
  const tail = line.slice(start).trim();
  if (tail !== '') {
    parts.push(tail);
  }

  return parts;
}

function fail(line: string, why: string): never {
  throw new Error(`unsupported mermaid syntax (${why}): ${line}`);
}

interface Parsed {
  readonly dashed: boolean;
  readonly label?: string;
  readonly node: string;
}

/**
 * Reads the nodes and edges of a flowchart in the supported subset: `flowchart LR|TD`, nodes as `A`, `A[text]`, `A(text)`, `A([text])` or `A{text}`, edges `-->`, `---`, `-.->` and `==>` with an optional `|label|`, chains of edges on one line, `%%` comments and `accTitle:`.
 * @param source - The text inside a mermaid code fence.
 * @returns The flowchart.
 * @throws Error - for any other diagram type or any syntax outside the subset (subgraphs, styling, click handlers and the rest), so nothing is silently dropped.
 */
export function parseFlowchart(source: string): Flowchart {
  const lines = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('%%'));
  const first = lines.shift() ?? '';
  const match = header.exec(first);
  if (match?.[1] === undefined) {
    throw new Error(`only flowcharts are drawn (start with "flowchart LR" or "flowchart TD"), got: ${first}`);
  }
  const direction: Direction = match[1] === 'LR' ? 'LR' : 'TD';
  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  let title = 'Diagram';

  const declare = (text: string): { readonly id: string; readonly rest: string } => {
    const found = nodeToken.exec(text);
    if (found?.[1] === undefined) {
      return fail(text, 'expected a node');
    }
    const [whole, id, rect, stadium, circle, round, diamond] = found;
    const label = rect ?? stadium ?? circle ?? round ?? diamond;
    const shape: Shape = diamond === undefined ? (rect === undefined ? 'round' : 'rect') : 'diamond';
    const known = nodes.get(id);
    if (label !== undefined) {
      nodes.set(id, { id, label: label.trim(), shape });
    } else if (known === undefined) {
      nodes.set(id, { id, label: id, shape: 'rect' });
    }

    return { id, rest: text.slice(whole.length) };
  };

  for (const line of lines) {
    const meta = /^acc(Title|Descr):\s*(.+)$/.exec(line);
    if (meta !== null) {
      if (meta[1] === 'Title') {
        title = (meta[2] ?? title).trim();
      }
      continue;
    }
    if (/^(subgraph|end|style|classDef|class|linkStyle|click|direction)\b/.test(line)) {
      fail(line, 'subgraphs, styling and interaction');
    }
    for (const statement of splitStatements(line)) {
      let { id: previous, rest } = declare(statement);
      while (rest.trim() !== '') {
        const edge = edgeToken.exec(rest);
        if (edge?.[1] === undefined) {
          fail(statement, 'unrecognised connector');
        }
        const next: Parsed = ((): Parsed => {
          const after = rest.slice(edge[0].length);
          const declared = declare(after);
          rest = declared.rest;

          const label = edge[2]?.trim().replace(/^"(.*)"$/u, '$1').trim();

          return { dashed: edge[1] === '-.->', ...(label === undefined || label === '' ? {} : { label }), node: declared.id };
        })();
        edges.push({ dashed: next.dashed, from: previous, ...(next.label === undefined ? {} : { label: next.label }), to: next.node });
        previous = next.node;
      }
    }
  }

  return { direction, edges, nodes: [...nodes.values()], title };
}

export interface PlacedNode extends FlowNode {
  readonly height: number;
  readonly lines: readonly string[];
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface Layout {
  readonly edges: readonly FlowEdge[];
  readonly height: number;
  readonly nodes: readonly PlacedNode[];
  readonly width: number;
}

const charWidth = 7.4;
const lineHeight = 16;
const padX = 18;
const padY = 11;
const labelHeight = 14;
/** The space kept around a placed edge label, so a neighbouring label reads as a separate one. */
const labelClearance = labelHeight / 2;
const labelCharWidth = 6.4;

/** The characters a node label holds per line in the drawing at its natural size. */
const wrapAt = 22;
/** The characters a node label holds per line in the narrow drawing, which trades height for width. */
const narrowWrapAt = 12;
/** The characters a diamond label holds per line so text corners stay clear of slanted sides. */
const diamondWrapAt = 14;
/** The characters an edge label holds per line at its natural size. */
const naturalLabelWrapAt = 28;
/** The characters an edge label holds per line in a left-to-right drawing, keeping column gaps compact. */
const horizontalLabelWrapAt = 16;
/** The characters an edge label holds per line in the narrow drawing. */
const narrowLabelWrapAt = 24;
const layerGap = 64;
const horizontalLabelPad = 24;
const nodeGap = 26;
const margin = 14;
const diamondWidthGrow = 1.55;
const diamondHeightGrow = 1.75;
const minDiamondAspect = 0.38;
const half = 2;
const textBaseline = 4;
const arrowGap = 4;
const roundRadius = 5;
const minWidth = 56;
const strokePad = 2;
const descenderPad = 3;
const alignPasses = 2;
const targetTolerance = 0.5;
const bowLarge = 16;
const bowMedium = 12;
const bowSmall = 8;
const bowOffsets = [bowLarge, bowMedium, bowSmall] as const;
const vertexDxRatio = 0.15;
const vertexDyRatio = 0.35;
const naturalFreeLines = 2;

function wrap(label: string, limit: number): readonly string[] {
  const out: string[] = [];
  let current = '';
  for (const word of label.split(/\s+/)) {
    if (current !== '' && `${current} ${word}`.length > limit) {
      out.push(current);
      current = word;
    } else {
      current = current === '' ? word : `${current} ${word}`;
    }
  }
  if (current !== '') {
    out.push(current);
  }

  return out;
}

/* How many characters per line an edge label wraps to for this drawing orientation and width budget. */
function labelWrapLimit(direction: Direction, fit: Fit | undefined): number {
  if (fit !== undefined) {
    return narrowLabelWrapAt;
  }

  return direction === 'LR' ? horizontalLabelWrapAt : naturalLabelWrapAt;
}

/* An edge label's lines, wrapped to keep long labels inside the drawing and clear of neighbours. */
function edgeLabelLines(edge: FlowEdge, limit: number): readonly string[] {
  if (edge.label === undefined) {
    return [];
  }

  return wrap(edge.label, limit);
}

function size(node: FlowNode, limit: number): { readonly height: number; readonly lines: readonly string[]; readonly width: number } {
  const nodeLimit = node.shape === 'diamond' ? Math.min(limit, diamondWrapAt) : limit;
  const lines = wrap(node.label, nodeLimit);
  const text = Math.max(...lines.map((line) => line.length)) * charWidth;
  if (node.shape === 'diamond') {
    const width = Math.max(minWidth, (text + padX * half) * diamondWidthGrow);
    const height = Math.max((lineHeight * lines.length + padY * half) * diamondHeightGrow, width * minDiamondAspect);

    return { height, lines, width };
  }

  return { height: lineHeight * lines.length + padY * half, lines, width: Math.max(minWidth, text + padX * half) };
}

/** A width a layout must fit within, given as the widest the drawing may be in its own units. */
export interface Fit {
  readonly maxWidth: number;
}

/* Splits a layer into consecutive rows whose summed cross extent, with the gaps between, stays within the room, keeping the order; a node wider than the room gets a row of its own. */
function rows(layer: readonly string[], cross: (id: string) => number, room: number): readonly (readonly string[])[] {
  const out: string[][] = [];
  let current: string[] = [];
  let used = 0;
  for (const id of layer) {
    const extent = cross(id);
    if (current.length > 0 && used + nodeGap + extent > room) {
      out.push(current);
      current = [];
      used = 0;
    }
    used += (current.length === 0 ? 0 : nodeGap) + extent;
    current.push(id);
  }
  if (current.length > 0) {
    out.push(current);
  }

  return out;
}

/* Shifts nodes in one band toward their desired cross-axis centres while keeping siblings ordered, spaced by at least nodeGap, and within [minPos, maxPos]. Contiguous siblings sharing a target stay symmetrically centred on it as one block. */
function packBand(
  layer: readonly string[],
  targetOf: (id: string) => number | undefined,
  placement: {
    readonly bounds: { readonly maxPos: number; readonly minPos: number };
    readonly cross: (id: string) => number;
    readonly startPos: Map<string, number>;
  },
): void {
  const { bounds, cross, startPos } = placement;
  const { maxPos, minPos } = bounds;
  const currentCenter = (id: string): number => (startPos.get(id) ?? minPos) + cross(id) / half;
  const targets = layer.map(targetOf);
  const desired = Array.from<number>({ length: layer.length });
  let index = 0;
  while (index < layer.length) {
    const id = layer[index];
    const target = targets[index];
    if (id === undefined) {
      index += 1;
      continue;
    }
    if (target === undefined) {
      desired[index] = startPos.get(id) ?? minPos;
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < layer.length) {
      const nextTarget = targets[end];
      if (nextTarget === undefined || Math.abs(nextTarget - target) >= targetTolerance) {
        break;
      }
      end += 1;
    }
    const group = layer.slice(index, end);
    const groupSpan = group.reduce((total, member) => total + cross(member), 0) + nodeGap * Math.max(0, group.length - 1);
    let cursor = target - groupSpan / half;
    for (let offset = 0; offset < group.length; offset += 1) {
      const member = group[offset];
      if (member !== undefined) {
        desired[index + offset] = cursor;
        cursor += cross(member) + nodeGap;
      }
    }
    index = end;
  }
  const starts = layer.map((id, at) => Math.min(Math.max(desired[at] ?? currentCenter(id) - cross(id) / half, minPos), maxPos - cross(id)));
  for (let i = 1; i < starts.length; i += 1) {
    const previousId = layer[i - 1];
    const previousStart = starts[i - 1];
    const currentStart = starts[i];
    if (previousId !== undefined && previousStart !== undefined && currentStart !== undefined) {
      starts[i] = Math.max(currentStart, previousStart + cross(previousId) + nodeGap);
    }
  }
  const lastIndex = starts.length - 1;
  const lastId = layer[lastIndex];
  if (lastIndex >= 0 && lastId !== undefined) {
    starts[lastIndex] = Math.min(starts[lastIndex] ?? minPos, maxPos - cross(lastId));
  }
  for (let i = lastIndex - 1; i >= 0; i -= 1) {
    const currentId = layer[i];
    const nextStart = starts[i + 1];
    const currentStart = starts[i];
    if (currentId !== undefined && nextStart !== undefined && currentStart !== undefined) {
      starts[i] = Math.min(currentStart, nextStart - cross(currentId) - nodeGap);
    }
  }
  layer.forEach((id, at) => {
    const pos = starts[at];
    if (pos !== undefined) {
      startPos.set(id, pos);
    }
  });
}

/* Aligns single branches with their parents and children so lone nodes do not dog-leg back to the drawing's midline. */
function alignBands(
  bands: readonly (readonly string[])[],
  bandOf: ReadonlyMap<string, number>,
  dag: readonly FlowEdge[],
  placement: { readonly cross: (id: string) => number; readonly startPos: Map<string, number>; readonly widest: number },
): void {
  const { cross, startPos, widest } = placement;
  const bounds = { maxPos: margin + widest, minPos: margin };
  const center = (id: string): number => (startPos.get(id) ?? margin) + cross(id) / half;
  const meanCenter = (ids: readonly string[]): number | undefined =>
    ids.length === 0 ? undefined : ids.reduce((total, id) => total + center(id), 0) / ids.length;

  for (let pass = 0; pass < alignPasses; pass += 1) {
    for (let index = 1; index < bands.length; index += 1) {
      const layer = bands[index] ?? [];
      packBand(layer, (id) => meanCenter(dag.filter((edge) => edge.to === id && (bandOf.get(edge.from) ?? 0) < index).map((edge) => edge.from)), { bounds, cross, startPos });
    }
    for (let index = bands.length - half; index >= 0; index -= 1) {
      const layer = bands[index] ?? [];
      packBand(layer, (id) => meanCenter(dag.filter((edge) => edge.from === id && (bandOf.get(edge.to) ?? 0) > index).map((edge) => edge.to)), { bounds, cross, startPos });
    }
  }
}

/**
 * Lays a flowchart out in layers along its reading direction: each node sits one layer after the latest node it depends on, cycles are broken at the edge that closes them, and nodes within a layer are ordered by the mean position of what feeds them.
 * @param chart - The parsed flowchart.
 * @param fit - When given, the layout is made for a narrow column instead: it runs top to bottom whatever the chart's direction, wraps labels to fewer characters per line, and splits any layer wider than `fit.maxWidth` into stacked rows, so it stays within that width unless a single node is wider.
 * @returns Every node with a position and size, and the overall extent.
 */
export function layoutFlowchart(chart: Flowchart, fit?: Fit): Layout {
  const ids = chart.nodes.map((node) => node.id);
  const forward = chart.edges.filter((edge) => edge.from !== edge.to);
  /* Drop the edge that closes a cycle, found by a depth-first walk, so layering terminates. */
  const state = new Map<string, 'done' | 'open'>();
  const back = new Set<FlowEdge>();
  const visit = (id: string): void => {
    state.set(id, 'open');
    for (const edge of forward.filter((candidate) => candidate.from === id)) {
      const seen = state.get(edge.to);
      if (seen === 'open') {
        back.add(edge);
      } else if (seen === undefined) {
        visit(edge.to);
      }
    }
    state.set(id, 'done');
  };
  for (const id of ids) {
    if (!state.has(id)) {
      visit(id);
    }
  }
  const dag = forward.filter((edge) => !back.has(edge));
  const layerOf = new Map<string, number>(ids.map((id) => [id, 0]));
  /* One relaxation pass per node settles every layer of an acyclic graph, since the longest path has fewer edges than there are nodes. */
  ids.forEach(() => {
    for (const edge of dag) {
      layerOf.set(edge.to, Math.max(layerOf.get(edge.to) ?? 0, (layerOf.get(edge.from) ?? 0) + 1));
    }
  });
  const layers: string[][] = [];
  for (const id of ids) {
    const layer = layerOf.get(id) ?? 0;
    layers[layer] = [...(layers[layer] ?? []), id];
  }
  const position = new Map<string, number>();
  for (const layer of layers) {
    for (const [index, id] of layer.entries()) {
      position.set(id, index);
    }
  }
  ids.forEach(() => {
    layers.forEach((layer, index) => {
      if (index === 0) {
        return;
      }
      const mean = (id: string): number => {
        const parents = dag.filter((edge) => edge.to === id).map((edge) => position.get(edge.from) ?? 0);

        return parents.length === 0 ? (position.get(id) ?? 0) : parents.reduce((a, b) => a + b, 0) / parents.length;
      };
      layer.sort((a, b) => mean(a) - mean(b) || (position.get(a) ?? 0) - (position.get(b) ?? 0));
      for (const [order, id] of layer.entries()) {
        position.set(id, order);
      }
    });
  });
  const limit = fit === undefined ? wrapAt : narrowWrapAt;
  const measured = new Map(chart.nodes.map((node) => [node.id, size(node, limit)]));
  const horizontal = fit === undefined && chart.direction === 'LR';
  const edgeWrap = labelWrapLimit(chart.direction, fit);
  const main = (id: string): number => (horizontal ? (measured.get(id)?.width ?? 0) : (measured.get(id)?.height ?? 0));
  const cross = (id: string): number => (horizontal ? (measured.get(id)?.height ?? 0) : (measured.get(id)?.width ?? 0));
  const room = fit === undefined ? Number.POSITIVE_INFINITY : fit.maxWidth - margin * half;
  const bands = layers.flatMap((layer) => rows(layer, cross, room));
  const layerCross = bands.map((layer) => layer.reduce((total, id) => total + cross(id), 0) + nodeGap * Math.max(0, layer.length - 1));
  /* A top-to-bottom drawing is at least as wide, margins and label halo included, as its widest edge label line, so no label runs past its edge; the layers are centred in any extra width. */
  const labelled = horizontal ? 0 : Math.max(0, ...chart.edges.flatMap((edge) => edgeLabelLines(edge, edgeWrap).map((line) => line.length * labelCharWidth + strokePad * half))) - margin * half;
  const widest = Math.max(0, labelled, ...layerCross);
  const bandOf = new Map(bands.flatMap((layer, index) => layer.map((id) => [id, index] as const)));
  const startPos = new Map<string, number>();
  bands.forEach((layer, index) => {
    let along = margin + (widest - (layerCross[index] ?? 0)) / half;
    for (const id of layer) {
      startPos.set(id, along);
      along += cross(id) + nodeGap;
    }
  });
  alignBands(bands, bandOf, dag, { cross, startPos, widest });
  const placed = new Map<string, { readonly x: number; readonly y: number }>();
  let offset = margin;
  /* Widen the gap after a band when edge labels need room: horizontally for left-to-right drawings, vertically for extra lines in top-to-bottom drawings. */
  const gapAfter = (index: number): number => {
    const crossing = chart.edges.filter((edge) => {
      const from = bandOf.get(edge.from) ?? 0;
      const to = bandOf.get(edge.to) ?? 0;

      return Math.min(from, to) <= index && index < Math.max(from, to);
    });
    if (horizontal) {
      const direct = crossing.filter((edge) => Math.abs((bandOf.get(edge.to) ?? 0) - (bandOf.get(edge.from) ?? 0)) === 1);
      const maxWidth = Math.max(0, ...direct.flatMap((edge) => edgeLabelLines(edge, edgeWrap).map((line) => line.length * labelCharWidth)));

      return maxWidth === 0 ? layerGap : Math.max(layerGap, Math.ceil(maxWidth + horizontalLabelPad));
    }

    const lines = crossing.reduce((total, edge) => total + edgeLabelLines(edge, edgeWrap).length, 0);

    return fit === undefined ? layerGap + (labelHeight + labelClearance) * Math.max(0, lines - naturalFreeLines) : layerGap + (labelHeight + labelClearance) * lines;
  };
  let lastGap = 0;
  bands.forEach((layer, index) => {
    const depth = Math.max(0, ...layer.map((id) => main(id)));
    for (const id of layer) {
      const mainStart = offset + (depth - main(id)) / half;
      const along = startPos.get(id) ?? margin;
      placed.set(id, horizontal ? { x: mainStart, y: along } : { x: along, y: mainStart });
    }
    lastGap = gapAfter(index);
    offset += depth + lastGap;
  });
  const nodes = chart.nodes.map((node): PlacedNode => {
    const box = measured.get(node.id) ?? size(node, limit);
    const at = placed.get(node.id) ?? { x: margin, y: margin };

    return { ...node, ...box, x: at.x, y: at.y };
  });
  const span = offset - lastGap + margin;
  const across = widest + margin * half;

  return { edges: chart.edges, height: horizontal ? across : span, nodes, width: horizontal ? span : across };
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function fixed(value: number): string {
  return String(Number(value.toFixed(1)));
}

/* Where a ray from a box's centre towards a point leaves the box: a rectangle's edge, or a diamond's. */
function exitPoint(node: PlacedNode, towards: Point): Point {
  const cx = node.x + node.width / half;
  const cy = node.y + node.height / half;
  const dx = towards.x - cx;
  const dy = towards.y - cy;
  const rx = Math.abs(dx) / (node.width / half);
  const ry = Math.abs(dy) / (node.height / half);
  const reach = node.shape === 'diamond' ? rx + ry : Math.max(rx, ry);

  return reach === 0 ? { x: cx, y: cy } : { x: cx + dx / reach, y: cy + dy / reach };
}

function boxOf(node: PlacedNode): Rect {
  return { bottom: node.y + node.height, left: node.x, right: node.x + node.width, top: node.y };
}

function segmentClear(a: Point, b: Point, grown: ReadonlyMap<string, Rect>, skip: ReadonlySet<string>): boolean {
  for (const [id, rect] of grown) {
    if (!skip.has(id) && segmentHitsRect(a, b, rect)) {
      return false;
    }
  }

  return true;
}

/* Snaps a diamond connection to its closest cardinal vertex when the link leaves cleanly along that axis, keeping the segment clear of every other node. */
function diamondPort(node: PlacedNode, towards: Point, grown: ReadonlyMap<string, Rect>, skip: ReadonlySet<string>): Point {
  if (node.shape !== 'diamond') {
    return exitPoint(node, towards);
  }
  const cx = node.x + node.width / half;
  const cy = node.y + node.height / half;
  const dx = towards.x - cx;
  const dy = towards.y - cy;
  let candidate: Point | undefined;
  if (Math.abs(dx) <= node.width * vertexDxRatio) {
    const vy = dy >= 0 ? node.y + node.height : node.y;
    const outward = dy >= 0 ? towards.y > vy : towards.y < vy;
    if (outward) {
      candidate = { x: cx, y: vy };
    }
  } else if (Math.abs(dy) <= node.height * vertexDyRatio) {
    const vx = dx >= 0 ? node.x + node.width : node.x;
    const outward = dx >= 0 ? towards.x > vx : towards.x < vx;
    if (outward) {
      candidate = { x: vx, y: cy };
    }
  }

  return candidate !== undefined && segmentClear(candidate, towards, grown, skip) ? candidate : exitPoint(node, towards);
}

function pointInsideBox(point: Point, rect: Rect): boolean {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function bowedRoute(
  edge: FlowEdge,
  endpoints: { readonly from: PlacedNode; readonly to: PlacedNode },
  context: { readonly grown: ReadonlyMap<string, Rect>; readonly laid: Layout },
  sign: number,
): readonly Point[] | undefined {
  const { grown, laid } = context;
  const { from, to } = endpoints;
  const ca = { x: from.x + from.width / half, y: from.y + from.height / half };
  const cb = { x: to.x + to.width / half, y: to.y + to.height / half };
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return undefined;
  }
  const nx = (-dy / length) * sign;
  const ny = (dx / length) * sign;
  const skip = new Set([edge.from, edge.to]);
  const fromBox = boxOf(from);
  const toBox = boxOf(to);
  const edgePad = margin / half;

  for (const offset of bowOffsets) {
    const mid: Point = { x: (ca.x + cb.x) / half + nx * offset, y: (ca.y + cb.y) / half + ny * offset };
    const inBounds = mid.x >= edgePad && mid.x <= laid.width - edgePad && mid.y >= edgePad && mid.y <= laid.height - edgePad;
    if (!inBounds || pointInsideBox(mid, fromBox) || pointInsideBox(mid, toBox)) {
      continue;
    }
    const start = exitPoint(from, mid);
    const end = exitPoint(to, mid);
    if (segmentClear(start, mid, grown, skip) && segmentClear(mid, end, grown, skip)) {
      return [start, mid, end];
    }
  }

  return undefined;
}

/** The extra room an edge keeps from a node it does not end at. */
const edgeClearance = 6;
const cornerRadius = 8;
/* Where along a segment a label may sit, best first: the middle, then either side of it. */
const centre = 0.5;
const nearCentre = 0.15;
const farFromCentre = 0.3;
const labelFractions = [centre, centre - nearCentre, centre + nearCentre, centre - farFromCentre, centre + farFromCentre] as const;
const penultimate = 2;
const nodeFont = 13;
const labelFont = 12;
/** The smallest rendered text size, in CSS pixels, that stays comfortably readable on a phone. */
const legibleFont = 10;
/** The article column's width, in CSS pixels, on a 390px-wide phone: the narrowest column every diagram must fit without scrolling and with legible text. */
const phoneColumn = 262;

/**
 * Each edge of a laid-out flowchart as a polyline from the border of its first node to the border of its last, bending only around other nodes so it never crosses one. Reciprocal and parallel straight links bow apart onto opposite sides so they never stack.
 * @param laid - The laid-out flowchart.
 * @returns The points of each edge, in the order of `laid.edges`.
 */
export function routeFlowchart(laid: Layout): readonly (readonly Point[])[] {
  const placed = new Map(laid.nodes.map((node) => [node.id, node]));
  const boxes = new Map(laid.nodes.map((node) => [node.id, boxOf(node)]));
  const grown = new Map([...boxes].map(([id, rect]) => [id, grow(rect, edgeClearance)] as const));
  const centres = new Map(laid.nodes.map((node) => [node.id, { x: node.x + node.width / half, y: node.y + node.height / half }]));
  const routes = routeAround(laid.edges, boxes, centres, edgeClearance);
  const directedCounts = new Map<string, number>();
  for (const edge of laid.edges) {
    const key = linkKey(edge);
    directedCounts.set(key, (directedCounts.get(key) ?? 0) + 1);
  }
  const seenDirected = new Map<string, number>();

  return laid.edges.map((edge) => {
    const from = placed.get(edge.from);
    const to = placed.get(edge.to);
    const route = routes.get(linkKey(edge));
    const first = route?.[1];
    const last = route?.[route.length - penultimate];
    if (from === undefined || to === undefined || route === undefined || first === undefined || last === undefined) {
      return [];
    }
    const key = linkKey(edge);
    const sameTotal = directedCounts.get(key) ?? 1;
    const sameIndex = seenDirected.get(key) ?? 0;
    seenDirected.set(key, sameIndex + 1);
    const hasReciprocal = laid.edges.some((other) => other.from === edge.to && other.to === edge.from);

    if (route.length === half && (hasReciprocal || sameTotal > 1)) {
      const sign = sameTotal > 1 ? (sameIndex % half === 0 ? 1 : -1) * (Math.floor(sameIndex / half) + 1) : 1;
      const bowed = bowedRoute(edge, { from, to }, { grown, laid }, sign);
      if (bowed !== undefined) {
        return bowed;
      }
    }
    const skip = new Set([edge.from, edge.to]);

    return [diamondPort(from, first, grown, skip), ...route.slice(1, -1), diamondPort(to, last, grown, skip)];
  });
}

/* The path through the points with each corner rounded. */
function roundedPath(points: readonly Point[]): string {
  const [start, ...rest] = points;
  if (start === undefined) {
    return '';
  }
  let path = `M${fixed(start.x)} ${fixed(start.y)}`;
  rest.forEach((point, index) => {
    const before = points[index];
    const after = points[index + 2];
    if (before === undefined || after === undefined) {
      path += `L${fixed(point.x)} ${fixed(point.y)}`;

      return;
    }
    const inLength = Math.hypot(before.x - point.x, before.y - point.y);
    const outLength = Math.hypot(after.x - point.x, after.y - point.y);
    const radius = Math.min(cornerRadius, inLength / half, outLength / half);
    const near = (other: Point, length: number): Point => ({ x: point.x + ((other.x - point.x) / length) * radius, y: point.y + ((other.y - point.y) / length) * radius });
    const entry = near(before, inLength);
    const exit = near(after, outLength);
    path += `L${fixed(entry.x)} ${fixed(entry.y)}Q${fixed(point.x)} ${fixed(point.y)} ${fixed(exit.x)} ${fixed(exit.y)}`;
  });

  return path;
}

/* What a label must keep clear of: the nodes, and the labels already placed. */
interface Obstacles {
  readonly labels: readonly Rect[];
  readonly nodes: readonly Rect[];
}

/* The point on a polyline at a fraction of the way along one of its segments, for a label (its baseline centre) that must not sit on a node or another label, moved sideways where needed so the whole label stays inside the drawing. Points centred on the line are preferred; only when none is free does the label sit beside the line instead. */
function labelAt(
  points: readonly Point[],
  obstacles: Obstacles,
  label: { readonly height: number; readonly width: number },
  bounds: { readonly height: number; readonly width: number },
): Point {
  const { height, width } = label;
  const { labels: taken, nodes: boxes } = obstacles;
  const minX = Math.min(bounds.width / half, width / half + strokePad);
  const insideX = (x: number): number => Math.min(Math.max(x, minX), bounds.width - minX);
  const minY = Math.min(bounds.height / half, height + strokePad);
  const maxY = Math.max(minY, bounds.height - descenderPad - strokePad);
  const insideY = (y: number): number => Math.min(Math.max(y, minY), maxY);
  const beside = width / half + arrowGap;
  const verticalOffset = height / half + arrowGap;
  const offsets: readonly { readonly dx: number; readonly dy: number; readonly rank: number }[] = [
    { dx: 0, dy: 0, rank: 0 },
    { dx: -beside, dy: 0, rank: 1 },
    { dx: beside, dy: 0, rank: 1 },
    { dx: 0, dy: -verticalOffset, rank: 1 },
    { dx: 0, dy: verticalOffset, rank: 1 },
  ];
  const candidates = offsets.flatMap(({ dx, dy, rank }) =>
    points.slice(0, -1).flatMap((a, index) => {
      const b = points[index + 1];

      return b === undefined
        ? []
        : labelFractions.map((t) => ({
            length: Math.hypot(b.x - a.x, b.y - a.y),
            rank,
            x: insideX(a.x + (b.x - a.x) * t + dx),
            y: insideY(a.y + (b.y - a.y) * t - arrowGap + dy),
          }));
    }),
  );
  const free = (at: Point, pad: number): boolean =>
    boxes.every((box) => at.x + width / half <= box.left || at.x - width / half >= box.right || at.y - height >= box.bottom || at.y <= box.top) &&
    taken.every((other) => at.x + width / half + pad <= other.left || at.x - width / half - pad >= other.right || at.y + pad <= other.top || at.y - height - pad >= other.bottom);
  const ordered = [...candidates].sort((x, y) => x.rank - y.rank || y.length - x.length);

  /* Clear of other labels by the clearance where there is room, else merely not overlapping them. */
  return ordered.find((at) => free(at, labelClearance)) ?? ordered.find((at) => free(at, 0)) ?? ordered[0] ?? { x: 0, y: 0 };
}

function describe(chart: Flowchart): string {
  const nodeOf = (id: string): FlowNode | undefined => chart.nodes.find((node) => node.id === id);
  const label = (id: string): string => nodeOf(id)?.label ?? id;

  return chart.edges
    .map((edge) => {
      if (edge.label === undefined) {
        return `${label(edge.from)} leads to ${label(edge.to)}`;
      }
      const fromShape = nodeOf(edge.from)?.shape;

      return fromShape === 'diamond' ? `${label(edge.from)}, ${edge.label}, leads to ${label(edge.to)}` : `${label(edge.from)} (${edge.label}) leads to ${label(edge.to)}`;
    })
    .join('. ');
}

/* The smallest text a drawing of the chart holds: edge labels are drawn smaller than node labels. */
function smallestFont(chart: Flowchart): number {
  return chart.edges.some((edge) => edge.label !== undefined) ? labelFont : nodeFont;
}

/**
 * The widest a drawing of the chart may be, in its own units, and still show its smallest text at a legible size when scaled down to fit the phone column.
 * @param chart - The parsed flowchart.
 * @returns The width budget.
 */
export function narrowBudget(chart: Flowchart): number {
  return (phoneColumn * smallestFont(chart)) / legibleFont;
}

/** How to draw one flowchart. */
export interface DrawOptions {
  /** A class for the SVG element, so a figure's stylesheet can select one of its drawings. */
  readonly className?: string;
  /** When given, draws the narrow layout for that width instead of the natural one (see `layoutFlowchart`). */
  readonly fit?: Fit;
  /** A name unique on the page, so several diagrams in one document keep distinct internal ids; `diagram` when absent. */
  readonly id?: string;
}

/**
 * Draws a flowchart as one self-contained SVG, deterministic for equal input, in the page's own text colour so it follows light and dark themes. Each edge is routed around the nodes it does not join, labels sit clear of nodes, and a title and a description in words give it a text alternative. The SVG is its natural size where there is room and scales down with its container where there is not, keeping its proportions.
 * @param chart - The parsed flowchart.
 * @param options - How to draw it (see `DrawOptions`).
 * @returns SVG markup with a title and a description.
 */
export function diagramSvg(chart: Flowchart, options: DrawOptions = {}): string {
  const { className, fit, id = 'diagram' } = options;
  const edgeWrap = labelWrapLimit(chart.direction, fit);
  const laid = layoutFlowchart(chart, fit);
  const routes = routeFlowchart(laid);
  const boxes = laid.nodes.map((node) => boxOf(node));
  /* The extent of each edge label already placed, so a later label sits clear of it. */
  const taken: Rect[] = [];
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg"${className === undefined ? '' : ` class="${className}"`} viewBox="0 0 ${fixed(laid.width)} ${fixed(laid.height)}" width="${fixed(laid.width)}" role="img" aria-labelledby="${id}-title" aria-describedby="${id}-desc" style="max-width:100%;height:auto;color:inherit">`,
    `<title id="${id}-title">${escapeXml(chart.title)}</title>`,
    `<desc id="${id}-desc">${escapeXml(describe(chart))}</desc>`,
    `<defs><marker id="${id}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>`,
  ];
  laid.edges.forEach((edge, index) => {
    const points = routes[index] ?? [];
    if (points.length < half) {
      return;
    }
    parts.push(`<path d="${roundedPath(points)}" fill="none" stroke="currentColor" stroke-width="1.4"${edge.dashed ? ' stroke-dasharray="5 4"' : ''} marker-end="url(#${id}-arrow)"/>`);
    if (edge.label !== undefined) {
      const lines = edgeLabelLines(edge, edgeWrap);
      const extent = { height: lines.length * labelHeight, width: Math.max(...lines.map((line) => line.length)) * labelCharWidth };
      const at = labelAt(points, { labels: taken, nodes: boxes }, extent, { height: laid.height, width: laid.width });
      taken.push({ bottom: at.y + descenderPad, left: at.x - extent.width / half, right: at.x + extent.width / half, top: at.y - extent.height });
      /* The last line sits where a one-line label would, and earlier lines stack above it. */
      for (const [row, line] of lines.entries()) {
        parts.push(`<text x="${fixed(at.x)}" y="${fixed(at.y - (lines.length - 1 - row) * labelHeight)}" text-anchor="middle" font-size="${String(labelFont)}" fill="currentColor" stroke="var(--mantine-color-body, transparent)" stroke-width="4" paint-order="stroke">${escapeXml(line)}</text>`);
      }
    }
  });
  for (const node of laid.nodes) {
    const cx = node.x + node.width / half;
    const cy = node.y + node.height / half;
    const outline =
      node.shape === 'diamond'
        ? `<polygon points="${fixed(cx)},${fixed(node.y)} ${fixed(node.x + node.width)},${fixed(cy)} ${fixed(cx)},${fixed(node.y + node.height)} ${fixed(node.x)},${fixed(cy)}" fill="var(--mantine-color-body, transparent)" stroke="currentColor" stroke-width="1.4"/>`
        : `<rect x="${fixed(node.x)}" y="${fixed(node.y)}" width="${fixed(node.width)}" height="${fixed(node.height)}" rx="${node.shape === 'round' ? fixed(node.height / half) : String(roundRadius)}" fill="var(--mantine-color-body, transparent)" stroke="currentColor" stroke-width="1.4"/>`;
    const top = cy - ((node.lines.length - 1) * lineHeight) / half;
    const text = node.lines.map((line, index) => `<text x="${fixed(cx)}" y="${fixed(top + index * lineHeight + textBaseline)}" text-anchor="middle" font-size="${String(nodeFont)}" fill="currentColor">${escapeXml(line)}</text>`).join('');
    parts.push(`<g>${outline}${text}</g>`);
  }
  parts.push('</svg>');

  return parts.join('');
}

export interface Extracted {
  /* The markdown with each mermaid fence replaced by a placeholder element. */
  readonly markdown: string;
  /* The figure HTML for each placeholder, in order. */
  readonly html: readonly string[];
}

const fence = /^```mermaid[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;

/* The narrowest container that shows a drawing of this natural width with its smallest text still legible, in whole pixels so the generated query reads cleanly; rounding up keeps the switch on the legible side. */
function legibleWidth(chart: Flowchart, width: number): number {
  return Math.ceil((width * legibleFont) / smallestFont(chart));
}

/**
 * Draws one flowchart as a figure that fits its column without scrolling. A drawing narrow enough to stay legible in the phone column is the whole figure. A wider one is drawn twice, at its natural layout and at a narrow layout made for the phone column, and a container query on the figure shows the natural drawing only while the column is wide enough for its smallest text to stay legible, so wide windows keep the natural drawing and narrow ones get the narrow drawing.
 * @param chart - The parsed flowchart.
 * @param id - A name unique on the page.
 * @returns The figure HTML.
 */
export function diagramFigure(chart: Flowchart, id: string): string {
  const caption = chart.title === 'Diagram' ? '' : `<figcaption>${escapeXml(chart.title)}</figcaption>`;
  const natural = layoutFlowchart(chart);
  const budget = narrowBudget(chart);
  if (natural.width <= budget) {
    return `<figure class="diagram" id="${id}">${diagramSvg(chart, { id })}${caption}</figure>`;
  }
  const below = legibleWidth(chart, natural.width);
  /* An inline style element, because the switch width differs per diagram and a container query cannot read a custom property. */
  const rule = `<style>#${id}{container-type:inline-size}@container (max-width:${String(below - 1)}.98px){#${id}>.diagram-wide{display:none}}@container (min-width:${String(below)}px){#${id}>.diagram-narrow{display:none}}</style>`;
  const wide = diagramSvg(chart, { className: 'diagram-wide', id: `${id}-wide` });
  const narrow = diagramSvg(chart, { className: 'diagram-narrow', fit: { maxWidth: budget }, id: `${id}-narrow` });

  return `<figure class="diagram" id="${id}">${rule}${wide}${narrow}${caption}</figure>`;
}

/**
 * Replaces each mermaid code fence with a placeholder and draws it as a figure, so the fence stays in the markdown for github.com and the site shows the drawing.
 * @param markdown - A document body.
 * @param firstIndex - The index the first placeholder takes, so these share one numbering with other widgets.
 * @returns The rewritten markdown and one figure per fence.
 * @throws Error - when a fence is not a flowchart in the supported subset.
 */
export function extractDiagrams(markdown: string, firstIndex: number): Extracted {
  const html: string[] = [];
  const rewritten = markdown.replaceAll(fence, (_whole, source: string) => {
    html.push(diagramFigure(parseFlowchart(source), `diagram-${String(firstIndex + html.length)}`));

    return `<figure data-chart="${String(firstIndex + html.length - 1)}"></figure>`;
  });

  return { html, markdown: rewritten };
}

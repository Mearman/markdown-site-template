import type { GraphSubgraph } from './graph';
import { BOX_ASPECT, layoutForce, legalise } from './graph-force';
import type { ForceEdge, ForceNode, Size } from './graph-force';
import { textWidth } from './graph-label';
import { SUBGRAPH_HEADER_INSET_X } from './graph-typography';
import type { RouteNode, RouteSubgraph } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import { TOUCH } from './routing';
import type { Point } from './routing';

/* Compound layout for nested URL subgraphs: lays each subgraph out bottom-up on the routing grid, placing connected components of direct children with force layout and packing sibling components/subgraphs (or tightly wrapping single-child subgraphs) into a grid-aligned box below the subgraph's header. Pure and deterministic: basic arithmetic only, same bits on every processor. */

/** Horizontal padding inside a subgraph box on both left and right sides, in drawing units. */
export const SUBGRAPH_PAD_X = 2 * GRID_PITCH;

/** Bottom padding inside a subgraph box, in drawing units. */
export const SUBGRAPH_PAD_BOTTOM = 2 * GRID_PITCH;

const SUBGRAPH_PAD_TOP_TRACKS = 4;

/** Top padding inside a subgraph box, leaving room for the header and clearance above its children. */
export const SUBGRAPH_PAD_TOP = SUBGRAPH_PAD_TOP_TRACKS * GRID_PITCH;

/** Horizontal padding inside a tight single-child subgraph wrapper, in drawing units. */
export const SUBGRAPH_TIGHT_PAD_X = GRID_PITCH;

/** Bottom padding inside a tight single-child subgraph wrapper, in drawing units. */
export const SUBGRAPH_TIGHT_PAD_BOTTOM = GRID_PITCH;

/** Top padding inside a tight single-child subgraph wrapper, leaving room for the header and clearance. */
export const SUBGRAPH_TIGHT_PAD_TOP = 2 * GRID_PITCH;

/** Header height in grid rows. */
export const SUBGRAPH_HEADER_ROWS = 1;

/** Header height in drawing units. */
export const SUBGRAPH_HEADER_HEIGHT = SUBGRAPH_HEADER_ROWS * GRID_PITCH;

const HALF = 2;
const TARGET_ASPECT = 1.5;
const ASPECT_WEIGHT = 0.25;
const GOLDEN_COS = -0.7373688780783197;
const GOLDEN_SIN = 0.6754902942615238;
const FORCE_ITERATIONS = 260;
const IDEAL_EDGE = 150;
const REPULSION_RANGE = 520;
const COOLING = 0.985;
const START_STEP = 60;
const EPSILON = 1e-9;
const SEPARATION_BASE_ROUNDS = 2000;
const SEPARATION_ROUNDS_PER_ITEM = 32;

interface BoxItem {
  readonly id: string;
  readonly width: number;
  readonly height: number;
}

interface PlacedItem extends BoxItem {
  readonly left: number;
  readonly top: number;
}

interface PackedLayout {
  readonly height: number;
  readonly items: readonly PlacedItem[];
  readonly width: number;
}

interface SubgraphTree {
  readonly byId: ReadonlyMap<string, GraphSubgraph>;
  readonly nodeParent: ReadonlyMap<string, string>;
  readonly rootSubgraphs: readonly GraphSubgraph[];
}

interface SubgraphResult {
  readonly nodes: Map<string, RouteNode>;
  readonly subgraphs: Map<string, RouteSubgraph>;
  readonly root: RouteSubgraph;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const snapUnit = (value: number): number => Math.round(value / GRID_PITCH) * GRID_PITCH;

const snapCentre = (value: number, span: number): number => Math.round((value - span / HALF) / GRID_PITCH) * GRID_PITCH + span / HALF;

const snapSpan = (value: number): number => Math.ceil(value / GRID_PITCH) * GRID_PITCH;

const snapEvenSpan = (value: number): number => Math.ceil(value / (HALF * GRID_PITCH)) * (HALF * GRID_PITCH);

/**
 * Width reserved on the routing grid for a subgraph's top-left header label, snapped up to whole grid pitches.
 * @param label - The subgraph's displayed header label.
 * @returns Header width in drawing units.
 */
export function headerWidthOf(label: string): number {
  return Math.max(GRID_PITCH, Math.ceil((HALF * SUBGRAPH_HEADER_INSET_X + textWidth(label)) / GRID_PITCH) * GRID_PITCH);
}

function buildTree(nodes: readonly ForceNode[], subgraphs: readonly GraphSubgraph[]): SubgraphTree {
  const knownNodes = new Set(nodes.map((node) => node.id));
  const byId = new Map<string, GraphSubgraph>();
  const nodeParent = new Map<string, string>();
  const claim = (nodeId: string, subgraphId: string): void => {
    if (!knownNodes.has(nodeId)) {
      throw new Error(`subgraph ${subgraphId} references unknown node ${nodeId}`);
    }
    if (nodeParent.has(nodeId)) {
      throw new Error(`node ${nodeId} belongs to more than one subgraph`);
    }
    nodeParent.set(nodeId, subgraphId);
  };
  for (const subgraph of subgraphs) {
    if (byId.has(subgraph.id)) {
      throw new Error(`duplicate subgraph ${subgraph.id}`);
    }
    byId.set(subgraph.id, subgraph);
    if (subgraph.node !== undefined) {
      claim(subgraph.node, subgraph.id);
    }
    for (const nodeId of subgraph.nodes) {
      claim(nodeId, subgraph.id);
    }
  }
  const rootSubgraphs = subgraphs.filter((subgraph) => subgraph.parent === undefined);

  return { byId, nodeParent, rootSubgraphs };
}

function snapAndLegalise(items: readonly BoxItem[], rawCentres: ReadonlyMap<string, Point>, gap: number): Map<string, Point> {
  const sizes = new Map<string, Size>(items.map((item) => [item.id, { height: item.height, width: item.width }] as const));
  const snapped = new Map<string, Point>(
    [...rawCentres].map(([id, point]) => {
      const size = sizes.get(id);

      return [id, size === undefined ? { x: snapUnit(point.x), y: snapUnit(point.y) } : { x: snapCentre(point.x, size.width), y: snapCentre(point.y, size.height) }] as const;
    }),
  );
  const entries = [...snapped];
  const clashes = entries.some(([idA, a], index) =>
    entries.slice(index + 1).some(([idB, b]) => {
      const sa = sizes.get(idA);
      const sb = sizes.get(idB);
      if (sa === undefined || sb === undefined) {
        return false;
      }

      return Math.abs(a.x - b.x) < (sa.width + sb.width) / HALF + gap && Math.abs(a.y - b.y) < (sa.height + sb.height) / HALF + gap;
    }),
  );
  if (clashes) {
    legalise(sizes, snapped, gap);
    for (const [id, point] of snapped) {
      const size = sizes.get(id);
      snapped.set(id, size === undefined ? { x: snapUnit(point.x), y: snapUnit(point.y) } : { x: snapCentre(point.x, size.width), y: snapCentre(point.y, size.height) });
    }
  }

  return snapped;
}

function packRows(ordered: readonly BoxItem[], gap: number, limit: number): PackedLayout {
  const rows: BoxItem[][] = [];
  let current: BoxItem[] = [];
  let used = 0;
  for (const item of ordered) {
    if (current.length > 0 && used + gap + item.width > limit) {
      rows.push(current);
      current = [item];
      used = item.width;
    } else {
      used += (current.length === 0 ? 0 : gap) + item.width;
      current.push(item);
    }
  }
  if (current.length > 0) {
    rows.push(current);
  }
  const rowWidths = rows.map((row) => row.reduce((sum, item) => sum + item.width, 0) + gap * Math.max(0, row.length - 1));
  const rowHeights = rows.map((row) => Math.max(0, ...row.map((item) => item.height)));
  const width = Math.max(0, ...rowWidths);
  const height = rowHeights.reduce((sum, h) => sum + h, 0) + gap * Math.max(0, rows.length - 1);
  const items: PlacedItem[] = [];
  let y = 0;
  rows.forEach((row, rowIndex) => {
    const rowWidth = rowWidths[rowIndex] ?? 0;
    const rowHeight = rowHeights[rowIndex] ?? 0;
    let x = snapUnit((width - rowWidth) / HALF);
    for (const item of row) {
      items.push({ ...item, left: x, top: y + snapUnit((rowHeight - item.height) / HALF) });
      x += item.width + gap;
    }
    y += rowHeight + gap;
  });

  return { height, items, width };
}

function packBoxes(items: readonly BoxItem[], gap: number): PackedLayout {
  if (items.length === 0) {
    return { height: 0, items: [], width: 0 };
  }
  const ordered = [...items].sort((a, b) => b.height - a.height || b.width - a.width || byText(a.id, b.id));
  const limits = new Set<number>();
  let prefix = 0;
  for (const item of ordered) {
    prefix += (prefix === 0 ? 0 : gap) + item.width;
    limits.add(prefix);
  }
  let ascPrefix = 0;
  for (const item of [...items].sort((a, b) => a.width - b.width || byText(a.id, b.id))) {
    ascPrefix += (ascPrefix === 0 ? 0 : gap) + item.width;
    limits.add(ascPrefix);
  }
  const scoreOf = (layout: PackedLayout): number => {
    const ratio = layout.height === 0 ? TARGET_ASPECT : layout.width / layout.height;
    const distortion = Math.max(ratio / TARGET_ASPECT, TARGET_ASPECT / ratio) - 1;

    return layout.width * layout.height * (1 + ASPECT_WEIGHT * distortion);
  };
  let best: { readonly layout: PackedLayout; readonly score: number } | undefined;
  for (const limit of [...limits].sort((a, b) => a - b)) {
    const candidate = packRows(ordered, gap, limit);
    const score = scoreOf(candidate);
    if (best === undefined || score < best.score) {
      best = { layout: candidate, score };
    }
  }

  return best?.layout ?? { height: 0, items: [], width: 0 };
}

function connectedComponents(items: readonly BoxItem[], edges: readonly ForceEdge[]): readonly (readonly BoxItem[])[] {
  const byId = new Map(items.map((item) => [item.id, item] as const));
  const adjacency = new Map<string, string[]>(items.map((item) => [item.id, []]));
  for (const edge of edges) {
    adjacency.get(edge.from)?.push(edge.to);
    adjacency.get(edge.to)?.push(edge.from);
  }
  const seen = new Set<string>();
  const components: BoxItem[][] = [];
  for (const item of [...items].sort((a, b) => byText(a.id, b.id))) {
    if (seen.has(item.id)) {
      continue;
    }
    const queue = [item.id];
    const group: BoxItem[] = [];
    seen.add(item.id);
    for (let head = queue.shift(); head !== undefined; head = queue.shift()) {
      const node = byId.get(head);
      if (node !== undefined) {
        group.push(node);
      }
      for (const neighbour of adjacency.get(head) ?? []) {
        if (!seen.has(neighbour)) {
          seen.add(neighbour);
          queue.push(neighbour);
        }
      }
    }
    components.push(group);
  }

  return components;
}

function dedupeEdges(edges: readonly ForceEdge[]): ForceEdge[] {
  const pairs = new Map<string, ForceEdge>();
  for (const edge of edges) {
    if (edge.from === edge.to) {
      continue;
    }
    const key = edge.from < edge.to ? `${edge.from}|${edge.to}` : `${edge.to}|${edge.from}`;
    if (!pairs.has(key)) {
      pairs.set(key, edge);
    }
  }

  return [...pairs.values()];
}

function shiftSubgraphTree(nodes: Map<string, RouteNode>, subgraphs: Map<string, RouteSubgraph>, offset: Point): void {
  for (const [id, node] of nodes) {
    nodes.set(id, { ...node, x: node.x + offset.x, y: node.y + offset.y });
  }
  for (const [id, subgraph] of subgraphs) {
    subgraphs.set(id, { ...subgraph, x: subgraph.x + offset.x, y: subgraph.y + offset.y });
  }
}

interface LayoutContext {
  readonly position: typeof positionBoxes;
  readonly edges: readonly ForceEdge[];
  readonly gap: number;
  readonly nodeMap: ReadonlyMap<string, ForceNode>;
  readonly tree: SubgraphTree;
}

function layoutOneSubgraph(subgraphId: string, context: LayoutContext): SubgraphResult {
  const { edges, gap, nodeMap, tree } = context;
  const subgraph = tree.byId.get(subgraphId);
  if (subgraph === undefined) {
    throw new Error(`unknown subgraph ${subgraphId}`);
  }
  const childResults = new Map<string, SubgraphResult>();
  for (const childId of subgraph.subgraphs) {
    childResults.set(childId, layoutOneSubgraph(childId, context));
  }
  /* Map every descendant node of this subgraph to the direct child (node or child subgraph) that owns it. */
  const ownerInside = new Map<string, string>();
  for (const nodeId of subgraph.nodes) {
    ownerInside.set(nodeId, nodeId);
  }
  for (const [childId, result] of childResults) {
    for (const nodeId of result.nodes.keys()) {
      ownerInside.set(nodeId, childId);
    }
  }
  const childItems: BoxItem[] = [
    ...subgraph.nodes.map((nodeId) => {
      const node = nodeMap.get(nodeId);
      if (node === undefined) {
        throw new Error(`unknown node ${nodeId}`);
      }

      return { height: node.height, id: node.id, width: node.width };
    }),
    ...[...childResults.entries()].map(([childId, result]) => ({ height: result.root.height, id: childId, width: result.root.width })),
  ];
  const internalEdges = dedupeEdges(
    edges.flatMap((edge) => {
      const from = ownerInside.get(edge.from);
      const to = ownerInside.get(edge.to);

      return from !== undefined && to !== undefined && from !== to ? [{ from, to }] : [];
    }),
  );

  /* Lay out connected components of direct children via force layout, then pack components together. */
  interface ComponentBlock {
    readonly box: BoxItem;
    readonly offsets: ReadonlyMap<string, Point>;
  }
  const blocks: ComponentBlock[] = connectedComponents(childItems, internalEdges).map((component, index) => {
    const id = component.length === 1 ? (component[0]?.id ?? `c${String(index)}`) : `comp:${String(index)}`;
    if (component.length === 1) {
      const only = component[0];
      if (only === undefined) {
        return { box: { height: 0, id, width: 0 }, offsets: new Map() };
      }

      return {
        box: { height: only.height, id, width: only.width },
        offsets: new Map([[only.id, { x: only.width / HALF, y: only.height / HALF }]]),
      };
    }
    const memberIds = new Set(component.map((item) => item.id));
    const compEdges = internalEdges.filter((edge) => memberIds.has(edge.from) && memberIds.has(edge.to));
    const forced = context.position(component, compEdges, gap + GRID_PITCH, 'flat');
    const centres = snapAndLegalise(component, forced, gap);
    let minLeft = Number.POSITIVE_INFINITY;
    let minTop = Number.POSITIVE_INFINITY;
    let maxRight = Number.NEGATIVE_INFINITY;
    let maxBottom = Number.NEGATIVE_INFINITY;
    for (const item of component) {
      const at = centres.get(item.id) ?? { x: 0, y: 0 };
      minLeft = Math.min(minLeft, at.x - item.width / HALF);
      minTop = Math.min(minTop, at.y - item.height / HALF);
      maxRight = Math.max(maxRight, at.x + item.width / HALF);
      maxBottom = Math.max(maxBottom, at.y + item.height / HALF);
    }
    const offsets = new Map<string, Point>(
      component.map((item) => {
        const at = centres.get(item.id) ?? { x: 0, y: 0 };

        return [item.id, { x: at.x - minLeft, y: at.y - minTop }] as const;
      }),
    );

    return { box: { height: maxBottom - minTop, id, width: maxRight - minLeft }, offsets };
  });

  const blockMap = new Map(blocks.map((block) => [block.box.id, block] as const));
  const packed = packBoxes(blocks.map((block) => block.box), gap);
  const isTight = subgraph.nodes.length === 0 && subgraph.subgraphs.length === 1;
  const padX = isTight ? SUBGRAPH_TIGHT_PAD_X : SUBGRAPH_PAD_X;
  const padTop = isTight ? SUBGRAPH_TIGHT_PAD_TOP : SUBGRAPH_PAD_TOP;
  const padBottom = isTight ? SUBGRAPH_TIGHT_PAD_BOTTOM : SUBGRAPH_PAD_BOTTOM;
  const headerWidth = headerWidthOf(subgraph.label);
  const width = snapEvenSpan(Math.max(packed.width + HALF * padX, headerWidth + HALF * GRID_PITCH));
  const rawHeight = packed.height + padTop + padBottom;
  const height = isTight ? snapSpan(rawHeight) : snapEvenSpan(rawHeight);
  const extraX = Math.max(0, Math.floor((width - HALF * padX - packed.width) / HALF / GRID_PITCH) * GRID_PITCH);
  const extraY = Math.max(0, Math.floor((height - padTop - padBottom - packed.height) / HALF / GRID_PITCH) * GRID_PITCH);
  const originX = -width / HALF + padX + extraX;
  const originY = -height / HALF + padTop + extraY;

  const placedNodes = new Map<string, RouteNode>();
  const placedSubgraphs = new Map<string, RouteSubgraph>();
  for (const placedBlock of packed.items) {
    const block = blockMap.get(placedBlock.id);
    if (block === undefined) {
      continue;
    }
    for (const [childId, rel] of block.offsets) {
      const centre = { x: originX + placedBlock.left + rel.x, y: originY + placedBlock.top + rel.y };
      const childSubgraph = childResults.get(childId);
      if (childSubgraph !== undefined) {
        shiftSubgraphTree(childSubgraph.nodes, childSubgraph.subgraphs, centre);
        for (const [nid, node] of childSubgraph.nodes) {
          placedNodes.set(nid, node);
        }
        for (const [sid, sg] of childSubgraph.subgraphs) {
          placedSubgraphs.set(sid, sg);
        }
      } else {
        const node = nodeMap.get(childId);
        if (node !== undefined) {
          placedNodes.set(childId, { ...node, x: centre.x, y: centre.y });
        }
      }
    }
  }

  const root: RouteSubgraph = {
    headerHeight: SUBGRAPH_HEADER_HEIGHT,
    headerWidth,
    height,
    id: subgraph.id,
    ...(subgraph.node === undefined ? {} : { node: subgraph.node }),
    nodes: subgraph.nodes,
    ...(subgraph.parent === undefined ? {} : { parent: subgraph.parent }),
    subgraphs: subgraph.subgraphs,
    width,
    x: 0,
    y: 0,
  };
  if (subgraph.node !== undefined) {
    placedNodes.set(subgraph.node, { height, id: subgraph.node, width, x: 0, y: 0 });
  }
  placedSubgraphs.set(subgraph.id, root);

  return { nodes: placedNodes, root, subgraphs: placedSubgraphs };
}

function surfaceDistance(a: Point, b: Point, sizeA: Size, sizeB: Size): number {
  const gx = Math.max(0, Math.abs(b.x - a.x) - (sizeA.width + sizeB.width) / HALF) / BOX_ASPECT;
  const gy = Math.max(0, Math.abs(b.y - a.y) - (sizeA.height + sizeB.height) / HALF);

  return Math.max(Math.hypot(gx, gy), 1);
}

function spiralStart(ids: readonly string[]): Map<string, Point> {
  const positions = new Map<string, Point>();
  let direction = { x: 1, y: 0 };
  ids.forEach((id, index) => {
    const radius = START_STEP * Math.sqrt(index + 1);
    positions.set(id, { x: radius * direction.x, y: radius * direction.y });
    direction = { x: direction.x * GOLDEN_COS - direction.y * GOLDEN_SIN, y: direction.x * GOLDEN_SIN + direction.y * GOLDEN_COS };
  });

  return positions;
}

function separateWeighted(ids: readonly string[], sizes: ReadonlyMap<string, Size>, positions: Map<string, Point>, gap: number): void {
  const maxRounds = Math.max(SEPARATION_BASE_ROUNDS, ids.length * SEPARATION_ROUNDS_PER_ITEM);
  for (let round = 0; round < maxRounds; round += 1) {
    let moved = false;
    for (let i = 0; i < ids.length; i += 1) {
      const idA = ids[i] ?? '';
      const sizeA = sizes.get(idA);
      if (sizeA === undefined) {
        continue;
      }
      for (let j = i + 1; j < ids.length; j += 1) {
        const idB = ids[j] ?? '';
        const sizeB = sizes.get(idB);
        const a = positions.get(idA);
        const b = positions.get(idB);
        if (sizeB === undefined || a === undefined || b === undefined) {
          continue;
        }
        const overlapX = (sizeA.width + sizeB.width) / HALF + gap - Math.abs(a.x - b.x);
        const overlapY = (sizeA.height + sizeB.height) / HALF + gap - Math.abs(a.y - b.y);
        if (overlapX <= 0 || overlapY <= 0) {
          continue;
        }
        moved = true;
        const areaA = sizeA.width * sizeA.height;
        const areaB = sizeB.width * sizeB.height;
        const weightA = areaB / (areaA + areaB);
        const weightB = areaA / (areaA + areaB);
        if (overlapX < overlapY) {
          const shift = (overlapX + TOUCH) * (a.x <= b.x ? -1 : 1);
          positions.set(idA, { x: a.x + shift * weightA, y: a.y });
          positions.set(idB, { x: b.x - shift * weightB, y: b.y });
        } else {
          const shift = (overlapY + TOUCH) * (a.y <= b.y ? -1 : 1);
          positions.set(idA, { x: a.x, y: a.y + shift * weightA });
          positions.set(idB, { x: b.x, y: b.y - shift * weightB });
        }
      }
    }
    if (!moved) {
      return;
    }
  }
  legalise(sizes, positions, gap);
}

function layoutMixedBoxes(items: readonly ForceNode[], edges: readonly ForceEdge[], gap: number): Map<string, Point> {
  const ids = items.map((item) => item.id).sort(byText);
  const sizes = new Map<string, Size>(items.map((item) => [item.id, { height: item.height, width: item.width }] as const));
  const sortedEdges = [...edges]
    .map((edge) => (byText(edge.from, edge.to) <= 0 ? edge : { from: edge.to, to: edge.from }))
    .sort((a, b) => byText(`${a.from}|${a.to}`, `${b.from}|${b.to}`));
  const positions = spiralStart(ids);
  let step = START_STEP;
  for (let round = 0; round < FORCE_ITERATIONS; round += 1) {
    const push = new Map<string, { x: number; y: number }>(ids.map((id) => [id, { x: 0, y: 0 }]));
    for (let i = 0; i < ids.length; i += 1) {
      const idA = ids[i] ?? '';
      const sizeA = sizes.get(idA);
      const a = positions.get(idA);
      const pa = push.get(idA);
      if (sizeA === undefined || a === undefined || pa === undefined) {
        continue;
      }
      for (let j = i + 1; j < ids.length; j += 1) {
        const idB = ids[j] ?? '';
        const sizeB = sizes.get(idB);
        const b = positions.get(idB);
        const pb = push.get(idB);
        if (sizeB === undefined || b === undefined || pb === undefined) {
          continue;
        }
        const dx = (a.x - b.x) / BOX_ASPECT;
        const dy = a.y - b.y;
        const distance = Math.max(Math.hypot(dx, dy), 1);
        const surface = surfaceDistance(a, b, sizeA, sizeB);
        const magnitude = (REPULSION_RANGE * REPULSION_RANGE) / (surface * surface);
        const fx = (dx / distance) * magnitude * BOX_ASPECT;
        const fy = (dy / distance) * magnitude;
        pa.x += fx;
        pa.y += fy;
        pb.x -= fx;
        pb.y -= fy;
      }
    }
    for (const edge of sortedEdges) {
      const sizeA = sizes.get(edge.from);
      const sizeB = sizes.get(edge.to);
      const a = positions.get(edge.from);
      const b = positions.get(edge.to);
      const pa = push.get(edge.from);
      const pb = push.get(edge.to);
      if (sizeA === undefined || sizeB === undefined || a === undefined || b === undefined || pa === undefined || pb === undefined) {
        continue;
      }
      const dx = (b.x - a.x) / BOX_ASPECT;
      const dy = b.y - a.y;
      const distance = Math.max(Math.hypot(dx, dy), 1);
      const surface = surfaceDistance(a, b, sizeA, sizeB);
      const magnitude = ((surface - IDEAL_EDGE) * surface) / IDEAL_EDGE;
      const fx = (dx / distance) * magnitude * BOX_ASPECT;
      const fy = (dy / distance) * magnitude;
      pa.x += fx;
      pa.y += fy;
      pb.x -= fx;
      pb.y -= fy;
    }
    for (const id of ids) {
      const at = positions.get(id);
      const pushed = push.get(id);
      if (at === undefined || pushed === undefined) {
        continue;
      }
      const length = Math.max(Math.hypot(pushed.x, pushed.y), EPSILON);
      const move = Math.min(length, step);
      positions.set(id, { x: at.x + (pushed.x / length) * move, y: at.y + (pushed.y / length) * move });
    }
    step *= COOLING;
  }
  separateWeighted(ids, sizes, positions, gap);
  const snapped = new Map<string, Point>(
    [...positions].map(([id, point]) => {
      const size = sizes.get(id);

      return [id, size === undefined ? { x: snapUnit(point.x), y: snapUnit(point.y) } : { x: snapCentre(point.x, size.width), y: snapCentre(point.y, size.height) }] as const;
    }),
  );

  return snapAndLegalise(items, snapped, Math.max(GRID_PITCH, gap - GRID_PITCH));
}

/**
 * Position one set of sibling boxes independently of the rest of the drawing.
 * @param items - The boxes and their sizes.
 * @param edges - Connections between the boxes at this level.
 * @param gap - Separation between siblings.
 * @param kind - The force layout for individual nodes or for a mixture of nodes and groups.
 * @returns Centres by ID, before the parent positions this group.
 */
export function positionBoxes(items: readonly ForceNode[], edges: readonly ForceEdge[], gap: number, kind: 'flat' | 'mixed'): ReadonlyMap<string, Point> {
  return kind === 'flat' ? layoutForce(items, edges, { gap }).centres : layoutMixedBoxes(items, edges, gap);
}

/**
 * Lays out a graph with nested URL subgraphs on the routing grid. When `subgraphs` is empty, delegates straight to `layoutForce` without modifying flat-graph behaviour. Otherwise lays out each subgraph bottom-up, treats top-level subgraphs as rigid boxes alongside free nodes in the top-level force layout, and snaps all centres and container dimensions to the routing grid.
 * @param nodes - Every node with its box dimensions.
 * @param edges - Every edge between nodes.
 * @param subgraphs - Nested URL subgraphs in pre-order (parents before children).
 * @param options - Minimum sibling gap or that gap and a checkpointed force layout.
 * @returns Grid-snapped node placements and subgraph bounding boxes in input order.
 */
export function layoutCompound(
  nodes: readonly ForceNode[],
  edges: readonly ForceEdge[],
  subgraphs: readonly GraphSubgraph[],
  options: number | { readonly gap: number; readonly position: typeof positionBoxes },
): { readonly nodes: readonly RouteNode[]; readonly subgraphs: readonly RouteSubgraph[] } {
  const { gap, position } = typeof options === 'number' ? { gap: options, position: positionBoxes } : options;
  const gridGap = Math.ceil(gap / GRID_PITCH) * GRID_PITCH;
  if (subgraphs.length === 0) {
    const flat = position(nodes, edges, gap, 'flat');

    return {
      nodes: nodes.map((node): RouteNode => {
        const at = flat.get(node.id);
        if (at === undefined) {
          throw new Error(`the layout placed no box for ${node.id}`);
        }

        return { ...node, x: at.x, y: at.y };
      }),
      subgraphs: [],
    };
  }

  const tree = buildTree(nodes, subgraphs);
  const nodeMap = new Map(nodes.map((node) => [node.id, node] as const));
  const rootResults = new Map<string, SubgraphResult>();
  const topOwner = new Map<string, string>();
  const context: LayoutContext = { edges, gap: gridGap, nodeMap, position, tree };
  for (const root of tree.rootSubgraphs) {
    const result = layoutOneSubgraph(root.id, context);
    rootResults.set(root.id, result);
    for (const nodeId of result.nodes.keys()) {
      topOwner.set(nodeId, root.id);
    }
  }
  const topItems: ForceNode[] = [];
  for (const node of nodes) {
    if (!tree.nodeParent.has(node.id)) {
      topOwner.set(node.id, node.id);
      topItems.push(node);
    }
  }
  for (const root of tree.rootSubgraphs) {
    const placed = rootResults.get(root.id);
    if (placed !== undefined) {
      topItems.push({ height: placed.root.height, id: root.id, width: placed.root.width });
    }
  }
  const liftedEdges = dedupeEdges(
    edges.flatMap((edge) => {
      const from = topOwner.get(edge.from);
      const to = topOwner.get(edge.to);

      return from !== undefined && to !== undefined && from !== to ? [{ from, to }] : [];
    }),
  );
  const topCentres = position(topItems, liftedEdges, gridGap, 'mixed');

  const finalNodes = new Map<string, RouteNode>();
  const finalSubgraphs = new Map<string, RouteSubgraph>();
  for (const node of nodes) {
    if (!tree.nodeParent.has(node.id)) {
      const at = topCentres.get(node.id);
      if (at === undefined) {
        throw new Error(`the layout placed no box for ${node.id}`);
      }
      finalNodes.set(node.id, { ...node, x: at.x, y: at.y });
    }
  }
  for (const root of tree.rootSubgraphs) {
    const placed = rootResults.get(root.id);
    const at = topCentres.get(root.id);
    if (placed === undefined || at === undefined) {
      throw new Error(`the layout placed no subgraph for ${root.id}`);
    }
    shiftSubgraphTree(placed.nodes, placed.subgraphs, at);
    for (const [id, node] of placed.nodes) {
      finalNodes.set(id, node);
    }
    for (const [id, sg] of placed.subgraphs) {
      finalSubgraphs.set(id, sg);
    }
  }

  return {
    nodes: nodes.map((node) => {
      const placed = finalNodes.get(node.id);
      if (placed === undefined) {
        throw new Error(`missing placement for node ${node.id}`);
      }

      return placed;
    }),
    subgraphs: subgraphs.map((sg) => {
      const placed = finalSubgraphs.get(sg.id);
      if (placed === undefined) {
        throw new Error(`missing placement for subgraph ${sg.id}`);
      }

      return placed;
    }),
  };
}

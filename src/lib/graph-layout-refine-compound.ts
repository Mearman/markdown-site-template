import { SUBGRAPH_PAD_BOTTOM, SUBGRAPH_PAD_TOP, SUBGRAPH_PAD_X } from './graph-compound';
import { GRID_PITCH, NONE } from './graph-route-grid';
import { boxOf } from './graph-route-check';
import type { RouteNode, RouteSubgraph } from './graph-route-check';

/* Compound layout refinement moves on the routing grid: moves free nodes, rigidly translates root subgraphs, mirrors subgraphs horizontally/vertically and shifts/swaps direct children inside their subgraph while keeping every containment, merged-node locking, header clearance and sibling gap intact. Pure and deterministic: basic arithmetic only. */

const HALF = 2;
const EPSILON = 1e-9;

/** Straight-line crossing and length cost used during compound layout refinement. */
export interface CompoundCost {
  readonly crossings: number;
  readonly length: number;
}

/** Mutable node and subgraph coordinate buffers and static node/gap metadata for a refinement pass. */
export interface CompoundPlacement {
  readonly gap: number;
  readonly incident: readonly (readonly number[])[];
  readonly nodes: readonly RouteNode[];
  readonly sxs: Float64Array;
  readonly sys: Float64Array;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
}

/** Callbacks and step tables supplied by `refineLayout` so compound moves share its incremental crossing and subgraph-hit matrices. */
export interface CompoundOps {
  readonly centroidOf: (index: number) => { readonly x: number; readonly y: number } | undefined;
  readonly directions: readonly (readonly [number, number])[];
  readonly improves: (touched: readonly number[], before: CompoundCost, movedSubgraphs?: readonly number[]) => boolean;
  readonly reaches: readonly number[];
  readonly rounds: number;
  readonly standingCost: (touched: readonly number[]) => CompoundCost;
  readonly touchedBy: (indices: readonly number[]) => number[];
}

/** Summary of a compound refinement run: accepted move count, rounds executed and final placed subgraphs. */
export interface CompoundResult {
  readonly moves: number;
  readonly rounds: number;
  readonly subgraphs: readonly RouteSubgraph[];
}

interface InnerPad {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

interface CompoundState {
  readonly descendantNodes: readonly (readonly number[])[];
  readonly directNodes: readonly (readonly number[])[];
  readonly directSubgraphs: readonly (readonly number[])[];
  readonly freeNodes: readonly number[];
  readonly innerPads: readonly InnerPad[];
  readonly nodeParent: Int32Array;
  readonly rootSubgraphs: readonly number[];
  readonly subgraphOrder: readonly number[];
  readonly subgraphParent: Int32Array;
  readonly subgraphs: readonly RouteSubgraph[];
  readonly subtreeSubgraphs: readonly (readonly number[])[];
  readonly sxs: Float64Array;
  readonly sys: Float64Array;
}

interface CompoundContext {
  readonly ops: CompoundOps;
  readonly placement: CompoundPlacement;
  readonly state: CompoundState;
}

interface SizedBox {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const snapCentre = (value: number, span: number): number => Math.round((value - span / HALF) / GRID_PITCH) * GRID_PITCH + span / HALF;

function buildCompoundState(nodes: readonly RouteNode[], subgraphs: readonly RouteSubgraph[], placement: CompoundPlacement): CompoundState {
  const nodeIndex = new Map(nodes.map((node, index) => [node.id, index] as const));
  const sgIndex = new Map(subgraphs.map((subgraph, index) => [subgraph.id, index] as const));
  const { sxs, sys } = placement;
  subgraphs.forEach((subgraph, index) => {
    sxs[index] = snapCentre(subgraph.x, subgraph.width);
    sys[index] = snapCentre(subgraph.y, subgraph.height);
  });
  const nodeParent = new Int32Array(nodes.length).fill(NONE);
  const subgraphParent = new Int32Array(subgraphs.length).fill(NONE);
  const directNodes: number[][] = subgraphs.map(() => []);
  const directSubgraphs: number[][] = subgraphs.map(() => []);
  const mergedNodes = new Int32Array(subgraphs.length).fill(NONE);
  subgraphs.forEach((subgraph, index) => {
    if (subgraph.parent !== undefined) {
      const parent = sgIndex.get(subgraph.parent) ?? NONE;
      subgraphParent[index] = parent;
      if (parent !== NONE) {
        directSubgraphs[parent]?.push(index);
      }
    }
    if (subgraph.node !== undefined) {
      const merged = nodeIndex.get(subgraph.node);
      if (merged !== undefined) {
        nodeParent[merged] = index;
        mergedNodes[index] = merged;
      }
    }
    for (const nodeId of subgraph.nodes) {
      const ni = nodeIndex.get(nodeId);
      if (ni !== undefined) {
        nodeParent[ni] = index;
        directNodes[index]?.push(ni);
      }
    }
  });
  for (const list of directNodes) {
    list.sort((a, b) => byCodeUnit(nodes[a]?.id ?? '', nodes[b]?.id ?? ''));
  }
  for (const list of directSubgraphs) {
    list.sort((a, b) => byCodeUnit(subgraphs[a]?.id ?? '', subgraphs[b]?.id ?? ''));
  }
  const freeNodes = nodes.map((_, index) => index).filter((index) => (nodeParent[index] ?? NONE) === NONE).sort((a, b) => byCodeUnit(nodes[a]?.id ?? '', nodes[b]?.id ?? ''));
  const rootSubgraphs = subgraphs.map((_, index) => index).filter((index) => (subgraphParent[index] ?? NONE) === NONE).sort((a, b) => byCodeUnit(subgraphs[a]?.id ?? '', subgraphs[b]?.id ?? ''));

  const descendantNodes: number[][] = subgraphs.map(() => []);
  const subtreeSubgraphs: number[][] = subgraphs.map((_, index) => [index]);
  const depthOf = (index: number): number => {
    let depth = 0;
    let current = subgraphParent[index] ?? NONE;
    while (current !== NONE && depth < subgraphs.length) {
      depth += 1;
      current = subgraphParent[current] ?? NONE;
    }

    return depth;
  };
  const subgraphOrder = subgraphs.map((_, index) => index).sort((a, b) => depthOf(a) - depthOf(b) || byCodeUnit(subgraphs[a]?.id ?? '', subgraphs[b]?.id ?? ''));
  for (const index of [...subgraphOrder].reverse()) {
    const merged = mergedNodes[index] ?? NONE;
    const nodesHere = merged === NONE ? [...(directNodes[index] ?? [])] : [merged, ...(directNodes[index] ?? [])];
    const treesHere = [index];
    for (const child of directSubgraphs[index] ?? []) {
      nodesHere.push(...(descendantNodes[child] ?? []));
      treesHere.push(...(subtreeSubgraphs[child] ?? []));
    }
    descendantNodes[index] = nodesHere;
    subtreeSubgraphs[index] = treesHere;
  }

  const innerPads: InnerPad[] = subgraphs.map((subgraph, index) => {
    const sgBox = boxOf({ height: subgraph.height, width: subgraph.width, x: sxs[index] ?? subgraph.x, y: sys[index] ?? subgraph.y });
    let left = SUBGRAPH_PAD_X;
    let right = SUBGRAPH_PAD_X;
    let top = Math.max(SUBGRAPH_PAD_TOP, subgraph.headerHeight + HALF * GRID_PITCH);
    let bottom = SUBGRAPH_PAD_BOTTOM;
    for (const ni of directNodes[index] ?? []) {
      const node = nodes[ni];
      if (node !== undefined) {
        const nb = boxOf({ height: node.height, width: node.width, x: placement.xs[ni] ?? node.x, y: placement.ys[ni] ?? node.y });
        left = Math.min(left, nb.left - sgBox.left);
        right = Math.min(right, sgBox.right - nb.right);
        top = Math.min(top, nb.top - sgBox.top);
        bottom = Math.min(bottom, sgBox.bottom - nb.bottom);
      }
    }
    for (const ci of directSubgraphs[index] ?? []) {
      const child = subgraphs[ci];
      if (child !== undefined) {
        const cb = boxOf({ height: child.height, width: child.width, x: sxs[ci] ?? child.x, y: sys[ci] ?? child.y });
        left = Math.min(left, cb.left - sgBox.left);
        right = Math.min(right, sgBox.right - cb.right);
        top = Math.min(top, cb.top - sgBox.top);
        bottom = Math.min(bottom, sgBox.bottom - cb.bottom);
      }
    }
    const symX = Math.max(GRID_PITCH, Math.min(left, right));

    return {
      bottom: Math.max(GRID_PITCH, bottom),
      left: symX,
      right: symX,
      top: Math.max(subgraph.headerHeight + GRID_PITCH, top),
    };
  });

  return { descendantNodes, directNodes, directSubgraphs, freeNodes, innerPads, nodeParent, rootSubgraphs, subgraphOrder, subgraphParent, subgraphs, subtreeSubgraphs, sxs, sys };
}

function boxesKeepGap(a: SizedBox, b: SizedBox, gap: number): boolean {
  return Math.abs(a.x - b.x) >= (a.width + b.width) / HALF + gap || Math.abs(a.y - b.y) >= (a.height + b.height) / HALF + gap;
}

function innerRectOf(state: CompoundState, sgIndex: number): { readonly bottom: number; readonly left: number; readonly right: number; readonly top: number } {
  const subgraph = state.subgraphs[sgIndex];
  const pad = state.innerPads[sgIndex];
  if (subgraph === undefined || pad === undefined) {
    throw new Error(`no subgraph ${String(sgIndex)}`);
  }
  const cx = state.sxs[sgIndex] ?? subgraph.x;
  const cy = state.sys[sgIndex] ?? subgraph.y;

  return {
    bottom: cy + subgraph.height / HALF - pad.bottom,
    left: cx - subgraph.width / HALF + pad.left,
    right: cx + subgraph.width / HALF - pad.right,
    top: cy - subgraph.height / HALF + pad.top,
  };
}

function insideInner(box: SizedBox, inner: { readonly bottom: number; readonly left: number; readonly right: number; readonly top: number }): boolean {
  return box.x - box.width / HALF >= inner.left - EPSILON && box.x + box.width / HALF <= inner.right + EPSILON && box.y - box.height / HALF >= inner.top - EPSILON && box.y + box.height / HALF <= inner.bottom + EPSILON;
}

function clearTopBox(context: CompoundContext, box: SizedBox, ignore: { readonly node?: number; readonly subgraph?: number }): boolean {
  const { placement, state } = context;
  for (const ni of state.freeNodes) {
    if (ni === ignore.node) {
      continue;
    }
    const other = placement.nodes[ni];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: placement.xs[ni] ?? 0, y: placement.ys[ni] ?? 0 }, placement.gap)) {
      return false;
    }
  }
  for (const si of state.rootSubgraphs) {
    if (si === ignore.subgraph) {
      continue;
    }
    const other = state.subgraphs[si];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: state.sxs[si] ?? 0, y: state.sys[si] ?? 0 }, placement.gap)) {
      return false;
    }
  }

  return true;
}

function clearChildBox(
  context: CompoundContext,
  parentSg: number,
  box: SizedBox,
  ignore: { readonly nodes?: ReadonlySet<number>; readonly subgraphs?: ReadonlySet<number> },
): boolean {
  const { placement, state } = context;
  if (!insideInner(box, innerRectOf(state, parentSg))) {
    return false;
  }
  for (const ni of state.directNodes[parentSg] ?? []) {
    if (ignore.nodes?.has(ni) === true) {
      continue;
    }
    const other = placement.nodes[ni];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: placement.xs[ni] ?? 0, y: placement.ys[ni] ?? 0 }, placement.gap)) {
      return false;
    }
  }
  for (const si of state.directSubgraphs[parentSg] ?? []) {
    if (ignore.subgraphs?.has(si) === true) {
      continue;
    }
    const other = state.subgraphs[si];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: state.sxs[si] ?? 0, y: state.sys[si] ?? 0 }, placement.gap)) {
      return false;
    }
  }

  return true;
}

function translateSubtree(context: CompoundContext, sgIndex: number, offset: { readonly dx: number; readonly dy: number }): void {
  const { xs, ys } = context.placement;
  const { descendantNodes, subtreeSubgraphs, sxs, sys } = context.state;
  for (const ni of descendantNodes[sgIndex] ?? []) {
    xs[ni] = (xs[ni] ?? 0) + offset.dx;
    ys[ni] = (ys[ni] ?? 0) + offset.dy;
  }
  for (const si of subtreeSubgraphs[sgIndex] ?? []) {
    sxs[si] = (sxs[si] ?? 0) + offset.dx;
    sys[si] = (sys[si] ?? 0) + offset.dy;
  }
}

function tryMoveFreeNode(context: CompoundContext, index: number, to: { readonly x: number; readonly y: number }): boolean {
  const { ops, placement } = context;
  const { xs, ys } = placement;
  const self = placement.nodes[index];
  if (self === undefined || !clearTopBox(context, { height: self.height, width: self.width, x: to.x, y: to.y }, { node: index })) {
    return false;
  }
  const touched = ops.touchedBy([index]);
  const before = ops.standingCost(touched);
  const from = { x: xs[index] ?? 0, y: ys[index] ?? 0 };
  xs[index] = to.x;
  ys[index] = to.y;
  if (ops.improves(touched, before)) {
    return true;
  }
  xs[index] = from.x;
  ys[index] = from.y;

  return false;
}

function clearTopBoxIgnorePair(context: CompoundContext, box: SizedBox, ignore: { readonly a: number; readonly b: number }): boolean {
  const { placement, state } = context;
  for (const ni of state.freeNodes) {
    if (ni === ignore.a || ni === ignore.b) {
      continue;
    }
    const other = placement.nodes[ni];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: placement.xs[ni] ?? 0, y: placement.ys[ni] ?? 0 }, placement.gap)) {
      return false;
    }
  }
  for (const si of state.rootSubgraphs) {
    const other = state.subgraphs[si];
    if (other !== undefined && !boxesKeepGap(box, { height: other.height, width: other.width, x: state.sxs[si] ?? 0, y: state.sys[si] ?? 0 }, placement.gap)) {
      return false;
    }
  }

  return true;
}

function trySwapFreeNodes(context: CompoundContext, one: number, two: number): boolean {
  const { ops, placement } = context;
  const { xs, ys } = placement;
  const nodeOne = placement.nodes[one];
  const nodeTwo = placement.nodes[two];
  if (nodeOne === undefined || nodeTwo === undefined) {
    return false;
  }
  const first = { x: xs[one] ?? 0, y: ys[one] ?? 0 };
  const second = { x: xs[two] ?? 0, y: ys[two] ?? 0 };
  const boxOne = { height: nodeOne.height, width: nodeOne.width, x: snapCentre(second.x, nodeOne.width), y: snapCentre(second.y, nodeOne.height) };
  const boxTwo = { height: nodeTwo.height, width: nodeTwo.width, x: snapCentre(first.x, nodeTwo.width), y: snapCentre(first.y, nodeTwo.height) };
  if (!boxesKeepGap(boxOne, boxTwo, placement.gap) || !clearTopBoxIgnorePair(context, boxOne, { a: one, b: two }) || !clearTopBoxIgnorePair(context, boxTwo, { a: one, b: two })) {
    return false;
  }
  const touched = ops.touchedBy([one, two]);
  const before = ops.standingCost(touched);
  xs[one] = boxOne.x;
  ys[one] = boxOne.y;
  xs[two] = boxTwo.x;
  ys[two] = boxTwo.y;
  if (ops.improves(touched, before)) {
    return true;
  }
  xs[one] = first.x;
  ys[one] = first.y;
  xs[two] = second.x;
  ys[two] = second.y;

  return false;
}

function tryMoveRootSubgraph(context: CompoundContext, sgIndex: number, offset: { readonly dx: number; readonly dy: number }): boolean {
  const { ops, state } = context;
  const sg = state.subgraphs[sgIndex];
  if (sg === undefined) {
    return false;
  }
  const next = { height: sg.height, width: sg.width, x: (state.sxs[sgIndex] ?? 0) + offset.dx, y: (state.sys[sgIndex] ?? 0) + offset.dy };
  if (!clearTopBox(context, next, { subgraph: sgIndex })) {
    return false;
  }
  const touched = ops.touchedBy(state.descendantNodes[sgIndex] ?? []);
  const movedSubgraphs = state.subtreeSubgraphs[sgIndex] ?? [];
  if (touched.length === 0) {
    return false;
  }
  const before = ops.standingCost(touched);
  translateSubtree(context, sgIndex, offset);
  if (ops.improves(touched, before, movedSubgraphs)) {
    return true;
  }
  translateSubtree(context, sgIndex, { dx: -offset.dx, dy: -offset.dy });

  return false;
}

function directChildrenClear(context: CompoundContext, sgIndex: number): boolean {
  const { placement, state } = context;
  const inner = innerRectOf(state, sgIndex);
  const childBoxes: SizedBox[] = [];
  for (const ni of state.directNodes[sgIndex] ?? []) {
    const node = placement.nodes[ni];
    if (node !== undefined) {
      childBoxes.push({ height: node.height, width: node.width, x: placement.xs[ni] ?? 0, y: placement.ys[ni] ?? 0 });
    }
  }
  for (const si of state.directSubgraphs[sgIndex] ?? []) {
    const sg = state.subgraphs[si];
    if (sg !== undefined) {
      childBoxes.push({ height: sg.height, width: sg.width, x: state.sxs[si] ?? 0, y: state.sys[si] ?? 0 });
    }
  }

  return childBoxes.every((box, i) => insideInner(box, inner) && childBoxes.slice(i + 1).every((other) => boxesKeepGap(box, other, placement.gap)));
}

function tryMirrorHorizontal(context: CompoundContext, sgIndex: number): boolean {
  const { ops, placement, state } = context;
  const { xs } = placement;
  const { sxs } = state;
  const touched = ops.touchedBy(state.descendantNodes[sgIndex] ?? []);
  if (touched.length === 0) {
    return false;
  }
  const descNodes = state.descendantNodes[sgIndex] ?? [];
  const descSgs = state.subtreeSubgraphs[sgIndex] ?? [];
  const savedNodes = descNodes.map((ni) => xs[ni] ?? 0);
  const savedSgs = descSgs.map((si) => sxs[si] ?? 0);
  const axis = sxs[sgIndex] ?? 0;
  const before = ops.standingCost(touched);
  for (const ni of descNodes) {
    xs[ni] = snapCentre(HALF * axis - (xs[ni] ?? 0), placement.nodes[ni]?.width ?? 0);
  }
  for (const si of descSgs) {
    sxs[si] = snapCentre(HALF * axis - (sxs[si] ?? 0), state.subgraphs[si]?.width ?? 0);
  }
  if (descSgs.every((si) => directChildrenClear(context, si)) && ops.improves(touched, before, descSgs)) {
    return true;
  }
  descNodes.forEach((ni, idx) => {
    xs[ni] = savedNodes[idx] ?? 0;
  });
  descSgs.forEach((si, idx) => {
    sxs[si] = savedSgs[idx] ?? 0;
  });

  return false;
}

function tryMirrorVertical(context: CompoundContext, sgIndex: number): boolean {
  const { ops, placement, state } = context;
  if ((state.directNodes[sgIndex]?.length ?? 0) === 0 && (state.directSubgraphs[sgIndex]?.length ?? 0) <= 1) {
    return false;
  }
  const { ys } = placement;
  const { sys } = state;
  const touched = ops.touchedBy(state.descendantNodes[sgIndex] ?? []);
  if (touched.length === 0) {
    return false;
  }
  const descNodes = state.descendantNodes[sgIndex] ?? [];
  const descSgs = state.subtreeSubgraphs[sgIndex] ?? [];
  const savedNodes = descNodes.map((ni) => ys[ni] ?? 0);
  const savedSgs = descSgs.map((si) => sys[si] ?? 0);
  const inner = innerRectOf(state, sgIndex);
  const sumY = inner.top + inner.bottom;
  const before = ops.standingCost(touched);
  for (const ni of state.directNodes[sgIndex] ?? []) {
    ys[ni] = snapCentre(sumY - (ys[ni] ?? 0), placement.nodes[ni]?.height ?? 0);
  }
  for (const ci of state.directSubgraphs[sgIndex] ?? []) {
    const dy = snapCentre(sumY - (sys[ci] ?? 0), state.subgraphs[ci]?.height ?? 0) - (sys[ci] ?? 0);
    translateSubtree(context, ci, { dx: 0, dy });
  }
  if (directChildrenClear(context, sgIndex) && ops.improves(touched, before, descSgs)) {
    return true;
  }
  descNodes.forEach((ni, idx) => {
    ys[ni] = savedNodes[idx] ?? 0;
  });
  descSgs.forEach((si, idx) => {
    sys[si] = savedSgs[idx] ?? 0;
  });

  return false;
}

function tryMoveChildNode(context: CompoundContext, sgIndex: number, index: number, to: { readonly x: number; readonly y: number }): boolean {
  const { ops, placement } = context;
  const { xs, ys } = placement;
  const self = placement.nodes[index];
  if (self === undefined || !clearChildBox(context, sgIndex, { height: self.height, width: self.width, x: to.x, y: to.y }, { nodes: new Set([index]) })) {
    return false;
  }
  const touched = ops.touchedBy([index]);
  const before = ops.standingCost(touched);
  const from = { x: xs[index] ?? 0, y: ys[index] ?? 0 };
  xs[index] = to.x;
  ys[index] = to.y;
  if (ops.improves(touched, before)) {
    return true;
  }
  xs[index] = from.x;
  ys[index] = from.y;

  return false;
}

function trySwapChildNodes(context: CompoundContext, sgIndex: number, one: number, two: number): boolean {
  const { ops, placement } = context;
  const { xs, ys } = placement;
  const nodeOne = placement.nodes[one];
  const nodeTwo = placement.nodes[two];
  if (nodeOne === undefined || nodeTwo === undefined) {
    return false;
  }
  const first = { x: xs[one] ?? 0, y: ys[one] ?? 0 };
  const second = { x: xs[two] ?? 0, y: ys[two] ?? 0 };
  const pair = new Set([one, two]);
  const boxOne = { height: nodeOne.height, width: nodeOne.width, x: snapCentre(second.x, nodeOne.width), y: snapCentre(second.y, nodeOne.height) };
  const boxTwo = { height: nodeTwo.height, width: nodeTwo.width, x: snapCentre(first.x, nodeTwo.width), y: snapCentre(first.y, nodeTwo.height) };
  if (!boxesKeepGap(boxOne, boxTwo, placement.gap) || !clearChildBox(context, sgIndex, boxOne, { nodes: pair }) || !clearChildBox(context, sgIndex, boxTwo, { nodes: pair })) {
    return false;
  }
  const touched = ops.touchedBy([one, two]);
  const before = ops.standingCost(touched);
  xs[one] = boxOne.x;
  ys[one] = boxOne.y;
  xs[two] = boxTwo.x;
  ys[two] = boxTwo.y;
  if (ops.improves(touched, before)) {
    return true;
  }
  xs[one] = first.x;
  ys[one] = first.y;
  xs[two] = second.x;
  ys[two] = second.y;

  return false;
}

function tryMoveChildSubgraph(context: CompoundContext, parentSg: number, childSg: number, offset: { readonly dx: number; readonly dy: number }): boolean {
  const { ops, state } = context;
  const sg = state.subgraphs[childSg];
  if (sg === undefined) {
    return false;
  }
  const next = { height: sg.height, width: sg.width, x: (state.sxs[childSg] ?? 0) + offset.dx, y: (state.sys[childSg] ?? 0) + offset.dy };
  if (!clearChildBox(context, parentSg, next, { subgraphs: new Set([childSg]) })) {
    return false;
  }
  const touched = ops.touchedBy(state.descendantNodes[childSg] ?? []);
  if (touched.length === 0) {
    return false;
  }
  const movedSubgraphs = state.subtreeSubgraphs[childSg] ?? [];
  const before = ops.standingCost(touched);
  translateSubtree(context, childSg, offset);
  if (ops.improves(touched, before, movedSubgraphs)) {
    return true;
  }
  translateSubtree(context, childSg, { dx: -offset.dx, dy: -offset.dy });

  return false;
}

function trySwapChildSubgraphs(context: CompoundContext, parentSg: number, one: number, two: number): boolean {
  const { ops, placement, state } = context;
  const sgOne = state.subgraphs[one];
  const sgTwo = state.subgraphs[two];
  if (sgOne === undefined || sgTwo === undefined) {
    return false;
  }
  const first = { x: state.sxs[one] ?? 0, y: state.sys[one] ?? 0 };
  const second = { x: state.sxs[two] ?? 0, y: state.sys[two] ?? 0 };
  const pair = new Set([one, two]);
  const boxOne = { height: sgOne.height, width: sgOne.width, x: snapCentre(second.x, sgOne.width), y: snapCentre(second.y, sgOne.height) };
  const boxTwo = { height: sgTwo.height, width: sgTwo.width, x: snapCentre(first.x, sgTwo.width), y: snapCentre(first.y, sgTwo.height) };
  if (!boxesKeepGap(boxOne, boxTwo, placement.gap) || !clearChildBox(context, parentSg, boxOne, { subgraphs: pair }) || !clearChildBox(context, parentSg, boxTwo, { subgraphs: pair })) {
    return false;
  }
  const touched = ops.touchedBy([...(state.descendantNodes[one] ?? []), ...(state.descendantNodes[two] ?? [])]);
  if (touched.length === 0) {
    return false;
  }
  const movedSubgraphs = [...(state.subtreeSubgraphs[one] ?? []), ...(state.subtreeSubgraphs[two] ?? [])];
  const before = ops.standingCost(touched);
  const offsetOne = { dx: boxOne.x - first.x, dy: boxOne.y - first.y };
  const offsetTwo = { dx: boxTwo.x - second.x, dy: boxTwo.y - second.y };
  translateSubtree(context, one, offsetOne);
  translateSubtree(context, two, offsetTwo);
  if (ops.improves(touched, before, movedSubgraphs)) {
    return true;
  }
  translateSubtree(context, one, { dx: -offsetOne.dx, dy: -offsetOne.dy });
  translateSubtree(context, two, { dx: -offsetTwo.dx, dy: -offsetTwo.dy });

  return false;
}

function stepFreeNode(context: CompoundContext, index: number): number {
  const { ops, placement } = context;
  const centre = ops.centroidOf(index);
  let moved = centre !== undefined && tryMoveFreeNode(context, index, centre) ? 1 : 0;
  for (const reach of ops.reaches) {
    for (const [dx, dy] of ops.directions) {
      if (tryMoveFreeNode(context, index, { x: (placement.xs[index] ?? 0) + dx * reach * GRID_PITCH, y: (placement.ys[index] ?? 0) + dy * reach * GRID_PITCH })) {
        moved += 1;
      }
    }
  }

  return moved;
}

function stepRootSubgraph(context: CompoundContext, sgIndex: number): number {
  const { ops } = context;
  let moved = 0;
  for (const reach of ops.reaches) {
    for (const [dx, dy] of ops.directions) {
      if (tryMoveRootSubgraph(context, sgIndex, { dx: dx * reach * GRID_PITCH, dy: dy * reach * GRID_PITCH })) {
        moved += 1;
      }
    }
  }

  return moved;
}

function stepChildNode(context: CompoundContext, sgIndex: number, index: number): number {
  const { ops, placement } = context;
  const centre = ops.centroidOf(index);
  let moved = centre !== undefined && tryMoveChildNode(context, sgIndex, index, centre) ? 1 : 0;
  for (const reach of ops.reaches) {
    for (const [dx, dy] of ops.directions) {
      if (tryMoveChildNode(context, sgIndex, index, { x: (placement.xs[index] ?? 0) + dx * reach * GRID_PITCH, y: (placement.ys[index] ?? 0) + dy * reach * GRID_PITCH })) {
        moved += 1;
      }
    }
  }

  return moved;
}

function stepChildSubgraph(context: CompoundContext, parentSg: number, childSg: number): number {
  const { ops } = context;
  let moved = 0;
  for (const reach of ops.reaches) {
    for (const [dx, dy] of ops.directions) {
      if (tryMoveChildSubgraph(context, parentSg, childSg, { dx: dx * reach * GRID_PITCH, dy: dy * reach * GRID_PITCH })) {
        moved += 1;
      }
    }
  }

  return moved;
}

function refineSubgraph(context: CompoundContext, sgIndex: number): number {
  const { placement, state } = context;
  let moved = 0;
  if (tryMirrorHorizontal(context, sgIndex)) {
    moved += 1;
  }
  if (tryMirrorVertical(context, sgIndex)) {
    moved += 1;
  }
  const childrenNodes = state.directNodes[sgIndex] ?? [];
  for (const [rank, ni] of childrenNodes.entries()) {
    if ((placement.incident[ni] ?? []).length === 0) {
      continue;
    }
    moved += stepChildNode(context, sgIndex, ni);
    for (const other of childrenNodes.slice(rank + 1)) {
      if (trySwapChildNodes(context, sgIndex, ni, other)) {
        moved += 1;
      }
    }
  }
  const childrenSgs = state.directSubgraphs[sgIndex] ?? [];
  for (const [rank, ci] of childrenSgs.entries()) {
    moved += stepChildSubgraph(context, sgIndex, ci);
    for (const other of childrenSgs.slice(rank + 1)) {
      if (trySwapChildSubgraphs(context, sgIndex, ci, other)) {
        moved += 1;
      }
    }
  }

  return moved;
}

function runCompoundRounds(context: CompoundContext): { readonly moves: number; readonly rounds: number } {
  const { ops, placement, state } = context;
  let moves = 0;
  let rounds = 0;
  for (let changed = true; changed && rounds < ops.rounds; rounds += 1) {
    changed = false;
    for (const [rank, index] of state.freeNodes.entries()) {
      if ((placement.incident[index] ?? []).length === 0) {
        continue;
      }
      let moved = stepFreeNode(context, index);
      for (const other of state.freeNodes.slice(rank + 1)) {
        if (trySwapFreeNodes(context, index, other)) {
          moved += 1;
        }
      }
      moves += moved;
      changed ||= moved > 0;
    }
    for (const si of state.rootSubgraphs) {
      const moved = stepRootSubgraph(context, si);
      moves += moved;
      changed ||= moved > 0;
    }
    for (const si of state.subgraphOrder) {
      const moved = refineSubgraph(context, si);
      moves += moved;
      changed ||= moved > 0;
    }
  }

  return { moves, rounds };
}

/**
 * Runs compound-preserving refinement rounds over a placement whose nodes include nested subgraphs.
 * @param placement - Mutable placement buffers snapped to the routing grid.
 * @param subgraphs - Placed subgraphs in the drawing.
 * @param ops - Incremental crossing-cost callbacks and search parameters.
 * @returns Accepted moves, rounds run and refined subgraph boxes.
 */
export function refineCompound(placement: CompoundPlacement, subgraphs: readonly RouteSubgraph[], ops: CompoundOps): CompoundResult {
  const state = buildCompoundState(placement.nodes, subgraphs, placement);
  const done = runCompoundRounds({ ops, placement, state });

  return {
    moves: done.moves,
    rounds: done.rounds,
    subgraphs: subgraphs.map((subgraph, index) => ({ ...subgraph, x: state.sxs[index] ?? subgraph.x, y: state.sys[index] ?? subgraph.y })),
  };
}

import type { GraphSubgraph } from './graph';
import { HUB_DEGREE } from './graph-browser-position';
import { headerWidthOf, SUBGRAPH_HEADER_HEIGHT, SUBGRAPH_PAD_BOTTOM, SUBGRAPH_PAD_TOP, SUBGRAPH_PAD_X } from './graph-compound';
import type { ForceNode } from './graph-force';
import type { RouteEdge, RouteNode, RouteSubgraph, RoutedEdge } from './graph-route-check';
import { pairKey } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import type { Point } from './routing';

/* Keep a column on each side of the hub. Its height can grow without
   pushing the whole column further away. All gaps are in grid pitches. */
const COLUMN_GAP = 4;
const MIDDLE_GAP = 12;
const STUB = 2;
const SIDES = [-1, 1];
const EVEN_STEP = 2 * GRID_PITCH;
const even = (value: number): number => Math.ceil(value / EVEN_STEP) * EVEN_STEP;

export interface Cluster {
  readonly nodes: readonly RouteNode[];
  readonly subgraphs: readonly RouteSubgraph[];
}

export interface Fan extends Cluster {
  readonly centre: ForceNode;
}

interface Column extends Cluster {
  readonly width: number;
  readonly height: number;
}

interface Stack extends Column {
  readonly count: number;
  readonly shared: boolean;
}

interface Arm {
  readonly horizontal: number;
  readonly vertical: number;
  count: number;
  height: number;
}

export function translate<T extends Point>(item: T, x: number, y: number): T {
  return { ...item, x: item.x + x, y: item.y + y };
}

/* Keep a URL subtree together and leave its header free. */
function columnOf(id: string, nodes: ReadonlyMap<string, ForceNode>, groups: ReadonlyMap<string, GraphSubgraph>): Column {
  const node = nodes.get(id);
  if (node) {
    return { height: node.height, nodes: [{ ...node, x: 0, y: 0 }], subgraphs: [], width: node.width };
  }
  const group = groups.get(id);
  if (!group) {
    throw new Error(`unknown graph item ${id}`);
  }
  const headerWidth = headerWidthOf(group.label);
  const parts = [...group.nodes, ...group.subgraphs].map((child) => columnOf(child, nodes, groups));
  const width = even(Math.max(headerWidth + SUBGRAPH_PAD_X, ...parts.map((p) => p.width + 2 * SUBGRAPH_PAD_X)));
  const children: RouteNode[] = [];
  const nested: RouteSubgraph[] = [];
  let top = SUBGRAPH_PAD_TOP;
  for (const part of parts) {
    const y = top + part.height / 2;
    children.push(...part.nodes.map((child) => translate(child, 0, y)));
    nested.push(...part.subgraphs.map((child) => translate(child, 0, y)));
    top += part.height + COLUMN_GAP * GRID_PITCH;
  }
  const height = even(top - COLUMN_GAP * GRID_PITCH + SUBGRAPH_PAD_BOTTOM);
  const border = {
    headerHeight: SUBGRAPH_HEADER_HEIGHT, headerWidth, height, id, nodes: group.nodes,
    ...(group.parent === undefined ? {} : { parent: group.parent }), subgraphs: group.subgraphs, width, x: 0, y: 0,
  };

  return { height, nodes: children.map((child) => translate(child, 0, -height / 2)), subgraphs: [border, ...nested.map((child) => translate(child, 0, -height / 2))], width };
}

/* Open a horizontal channel in a tall column. A nested border moves with
   its children unless it straddles the channel, in which case it grows. */
function split(column: Stack): Stack {
  const gap = MIDDLE_GAP * GRID_PITCH;
  const subgraphs = column.subgraphs.map((group) => Math.abs(group.y) < group.height / 2
    ? { ...group, height: group.height + 2 * gap }
    : translate(group, 0, Math.sign(group.y) * gap));

  return {
    ...column, height: column.height + 2 * gap, nodes: column.nodes.map((node) => translate(node, 0, node.y < 0 ? -gap : gap)), subgraphs,
  };
}

function fanOf(centre: ForceNode, stacks: readonly Stack[], facePrevious: boolean): Fan | undefined {
  const capacity = centre.width / GRID_PITCH - 1;
  if (!stacks.length || stacks.reduce((sum, stack) => sum + stack.count, 0) > 2 * capacity) {
    return undefined;
  }
  const arms = SIDES.flatMap((horizontal) => [1, -1].map((vertical): Arm => ({ count: 0, height: MIDDLE_GAP * GRID_PITCH, horizontal, vertical })));
  const subgraphs: RouteSubgraph[] = [];
  const nodes: RouteNode[] = [];
  for (let stack of [...stacks].sort((a, b) => b.count - a.count || b.height - a.height)) {
    const candidates = stack.shared && facePrevious ? arms.filter((arm) => arm.horizontal < 0) : arms;
    const arm = [...candidates].sort((a, b) => a.count - b.count || a.height - b.height)[0];
    if (!arm) {
      return undefined;
    }
    let offset = arm.height + stack.height / 2;
    if (stack.count > centre.width / EVEN_STEP && !nodes.length) {
      stack = split(stack);
      offset = 0;
      for (const side of arms) {
        if (side.horizontal === arm.horizontal) {
          side.count = stack.count / 2;
          side.height = stack.height / 2 + SUBGRAPH_PAD_TOP * 2;
        }
      }
    } else {
      arm.height += stack.height + COLUMN_GAP * GRID_PITCH;
      arm.count += stack.count;
    }
    const x = arm.horizontal * (centre.width / 2 + COLUMN_GAP * GRID_PITCH + stack.width / 2);
    const y = arm.vertical * offset;
    nodes.push(...stack.nodes.map((node) => translate(node, x, y)));
    subgraphs.push(...stack.subgraphs.map((group) => translate(group, x, y)));
  }

  return { centre, nodes, subgraphs };
}

/**
 * Group low-degree nodes and complete URL subtrees around their dominant hub.
 * @param input - All sized nodes.
 * @param groups - URL hierarchy in parent-first order.
 * @param neighbours - Distinct neighbours of each node.
 * @returns Local placements and the ids excluded from the main force pass.
 */
export function groupFans(input: readonly ForceNode[], groups: readonly GraphSubgraph[], neighbours: ReadonlyMap<string, readonly string[]>): {
  readonly fans: readonly Fan[];
  readonly taken: ReadonlySet<string>;
  readonly grouped: ReadonlyMap<string, string>;
} {
  const byId = new Map(input.map((node) => [node.id, node]));
  const subgraphs = new Map(groups.map((group) => [group.id, group]));
  const root = new Map<string, string>();
  const grouped = new Map<string, string>();
  const merged = new Set<string>();
  for (const group of groups) {
    const id = group.parent === undefined ? group.id : root.get(group.parent);
    if (id === undefined) {
      throw new Error(`missing parent of ${group.id}`);
    }
    root.set(group.id, id);
    if (group.node !== undefined) {
      merged.add(id);
      grouped.set(group.node, id);
    }
    for (const node of group.nodes) {
      grouped.set(node, id);
    }
  }
  const links = new Map<string, string[]>();
  for (const { id } of input) {
    const key = grouped.get(id) ?? id;
    const all = links.get(key) ?? [];
    all.push(...neighbours.get(id) ?? []);
    links.set(key, all);
  }
  const hubs = input.filter(({ id }) => !grouped.has(id) && (neighbours.get(id)?.length ?? 0) >= HUB_DEGREE);
  const taken = new Set<string>();
  const fans: Fan[] = [];
  for (const hub of hubs) {
    const stacks: Stack[] = [];
    for (const [id, all] of links) {
      const count = all.filter((link) => link === hub.id).length;
      if (count > all.length / 2 && !taken.has(id) && !merged.has(id) && !hubs.some((other) => other.id === id)) {
        stacks.push({ ...columnOf(id, byId, subgraphs), count, shared: count < all.length });
      }
    }
    const fan = fanOf(hub, stacks, fans.length > 0);
    if (fan) {
      fans.push(fan);
      for (const item of [hub, ...fan.nodes, ...fan.subgraphs]) {
        taken.add(item.id);
      }
    }
  }

  return { fans, grouped, taken };
}

/**
 * Run adjacent tracks out of the hub, peeling off towards each row in turn.
 * Choose offsets after translation since a shift changes the diagonal grid.
 * @param fan - A local placement centred at zero.
 * @param hub - Its centre in final coordinates.
 * @param pairs - The graph's distinct links.
 * @returns The routes that fit on the two horizontal faces.
 */
export function fanRoutes(fan: Fan, hub: Point, pairs: ReadonlyMap<string, RouteEdge>): readonly RoutedEdge[] {
  const routes: RoutedEdge[] = [];
  const rx = fan.centre.width / EVEN_STEP;
  const ry = fan.centre.height / EVEN_STEP;
  for (const sy of SIDES) {
    let free = 2 * rx - 1;
    const side = fan.nodes.filter((node) => Math.sign(node.y) === sy && pairs.has(pairKey({ from: fan.centre.id, to: node.id })));
    /* Reserve ports at each outside end for links leaving the fan. An
       otherwise free port in the middle can be trapped behind every spoke. */
    const reserve = Math.max(0, Math.floor((free - side.length) / 2));
    for (const sx of SIDES) {
      const targets = side.filter((node) => Math.sign(node.x) === sx).sort((a, b) => Math.abs(a.y) - Math.abs(b.y));
      const origin = (sx * hub.x - sy * hub.y) / GRID_PITCH;
      let nextTrack = Infinity;
      const point = (u: number, v: number): Point => ({ x: hub.x + sx * u * GRID_PITCH, y: hub.y + sy * v * GRID_PITCH });
      let index = 0;
      for (const node of targets) {
        const link = pairs.get(pairKey({ from: fan.centre.id, to: node.id }));
        if (!link || free <= 0) {
          continue;
        }
        const u = rx - 1 - reserve - index;
        const v = Math.abs(node.y) / GRID_PITCH;
        /* The longest available diagonal gives the shortest two-bend path.
           Leave a straight stub at both ends and turn before the column,
           even when the target sits inside several nested group borders. */
        const limit = Math.min(u - ry, rx + COLUMN_GAP - v) - STUB;
        const track = Math.min(nextTrack, Math.floor((origin + limit) / Math.SQRT2));
        const offset = track * Math.SQRT2 - origin;
        const end = (Math.abs(node.x) - node.width / 2) / GRID_PITCH;
        if (v <= u - offset + 1 || v + offset >= end - 1) {
          continue;
        }
        const points = [point(u, ry), point(u, u - offset), point(v + offset, v), point(end, v)];
        routes.push({ ...link, points: link.from === fan.centre.id ? points : points.reverse() });
        nextTrack = track - 1;
        free -= 1;
        index += 1;
      }
    }
  }

  return routes;
}

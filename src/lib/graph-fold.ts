import type { DrawnNode, DrawnSubgraph } from '../components/GraphMarks';
import type { GraphDrawing } from './graph-drawing-view';
import { withHops } from './graph-hops';
import { boxOf, segmentsOf } from './graph-route-check';
import type { RouteEdge } from './graph-route-check';
import { GRID_PITCH } from './graph-route-grid';
import type { SelectableSubgraph } from './graph-selection';
import { segmentHitsRect } from './routing';
import type { Rect } from './routing';

/** The fewest nodes a hub may hide. A badge and its group-list entry cost about as much space as a few nodes, so folding fewer costs the reader more than it saves. */
export const MIN_FOLDED_NODES = 5;

export interface Folds {
  /** For each member, the node that stays on the map when its group closes. */
  readonly owner: ReadonlyMap<string, string>;
  /** Number of nodes revealed by opening each group. */
  readonly counts: ReadonlyMap<string, number>;
}

/* A group can have many internal links. Only distinct pairs crossing its
   boundary count, regardless of link direction or how often a page cites it. */
function singleExit(members: ReadonlySet<string>, neighbours: ReadonlyMap<string, ReadonlySet<string>>): string | undefined {
  let exit: string | undefined;
  for (const member of members) {
    for (const other of neighbours.get(member) ?? []) {
      if (!members.has(other)) {
        if (exit !== undefined) {
          return undefined;
        }
        exit = other;
      }
    }
  }

  return exit;
}

/**
 * Find branches on the complete drawing before hiding anything. Removing
 * leaves must never turn a bridge between two hubs into another leaf.
 * @param edges - Links between nodes.
 * @param groups - The URL hierarchy, including any merged prefix nodes.
 * @param minimum - The fewest nodes a branch may hide; a smaller one stays open.
 * @returns Disjoint groups, each with a visible, independently selectable hub.
 */
export function foldsOf(edges: readonly RouteEdge[], groups: readonly SelectableSubgraph[], minimum: number): Folds {
  const neighbours = new Map<string, Set<string>>();
  const add = (id: string, other: string): void => {
    const links = neighbours.get(id) ?? new Set<string>();
    links.add(other);
    neighbours.set(id, links);
  };
  for (const { from, to } of edges) {
    if (from !== to) {
      add(from, to);
      add(to, from);
    }
  }
  const byId = new Map(groups.map((group) => [group.id, group]));
  const branches: { hub: string; degree: number; members: ReadonlySet<string> }[] = [];
  const consider = (members: ReadonlySet<string>): void => {
    const hub = singleExit(members, neighbours);
    const degree = hub === undefined ? 0 : neighbours.get(hub)?.size ?? 0;
    // An isolated pair has no better connected end.
    if (hub !== undefined && degree > 1) {
      branches.push({ degree, hub, members });
    }
  };
  /* On a merged group the box is itself a linked node. Fold it as a
     whole so it never loses its last child and becomes an empty frame. */
  const merged = new Set<string>();
  const membersOf = (group: SelectableSubgraph, insideMerged: boolean): string[] => {
    const members = [...group.nodes];
    if (group.node !== undefined) {
      members.push(group.node);
    }
    for (const id of group.subgraphs) {
      const child = byId.get(id);
      if (child) {
        members.push(...membersOf(child, insideMerged || group.node !== undefined));
      }
    }
    if (group.node !== undefined) {
      for (const id of members) {
        merged.add(id);
      }
    }
    if (!insideMerged) {
      consider(new Set(members));
    }

    return members;
  };
  const nested = new Set(groups.flatMap((group) => group.subgraphs));
  for (const group of groups) {
    if (!nested.has(group.id)) {
      membersOf(group, false);
    }
  }
  for (const [id, links] of neighbours) {
    if (links.size === 1 && !merged.has(id)) {
      consider(new Set([id]));
    }
  }

  /* When either side of a link can fold, keep the busier end. Prefer
     the whole subtree at that end. A hub can never itself be hidden. */
  branches.sort((a, b) => b.degree - a.degree || b.members.size - a.members.size || a.hub.localeCompare(b.hub, 'en-GB'));
  /* A hub that ends up hiding fewer than the minimum stays open, and its
     members may then be claimed by another branch, so assign again without it. */
  const declined = new Set<string>();
  for (;;) {
    const owner = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const { hub, members } of branches) {
      if (declined.has(hub) || owner.has(hub) || [...members].some((id) => owner.has(id) || counts.has(id))) {
        continue;
      }
      for (const id of members) {
        owner.set(id, hub);
      }
      counts.set(hub, (counts.get(hub) ?? 0) + members.size);
    }
    const small = [...counts].filter(([, count]) => count < minimum).map(([hub]) => hub);
    if (!small.length) {
      return { counts, owner };
    }
    for (const hub of small) {
      declined.add(hub);
    }
  }
}

function enclosing(boxes: readonly Rect[], padding: number): Rect {
  return {
    bottom: Math.max(...boxes.map((box) => box.bottom)) + padding,
    left: Math.min(...boxes.map((box) => box.left)) - padding,
    right: Math.max(...boxes.map((box) => box.right)) + padding,
    top: Math.min(...boxes.map((box) => box.top)) - padding,
  };
}

/* Fold the URL boxes from the inside out. Pass a lone surviving node up to
   its parent, as for URL groups in the original graph. Only move a header
   when the new position stays clear of the remaining routes. */
function visibleGroups(drawing: GraphDrawing, nodes: readonly DrawnNode[], edges: GraphDrawing['edges']): readonly DrawnSubgraph[] {
  const byId = new Map(drawing.subgraphs.map((group) => [group.id, group]));
  const visible = new Map<string, DrawnSubgraph>();
  const boxes = new Map(nodes.map((node) => [node.id, boxOf(node)]));
  const segments = edges.flatMap(({ points }) => segmentsOf(points));
  const visit = (group: DrawnSubgraph): string[] => {
    const children = group.nodes.filter((id) => boxes.has(id));
    const subgraphs: string[] = [];
    for (const id of group.subgraphs) {
      const child = byId.get(id);
      if (child) {
        children.push(...visit(child));
        if (visible.has(id)) {
          subgraphs.push(id);
        }
      }
    }
    const merged = group.node !== undefined && boxes.has(group.node);
    if (!merged && !subgraphs.length && children.length < 2) {
      return children;
    }
    const changed = children.length !== group.nodes.length || group.subgraphs.some((id) => visible.get(id) !== byId.get(id));
    const kept = changed ? { ...group, nodes: children, subgraphs } : group;
    let result = kept;
    if (changed && !merged) {
      const outer = boxOf(group);
      const items = [...children, ...subgraphs].flatMap((id) => boxes.get(id) ?? []);
      const inner = enclosing(items, GRID_PITCH);
      const left = Math.min(inner.left, outer.right - group.headerWidth);
      const top = inner.top - group.headerHeight;
      const right = Math.max(inner.right, left + group.headerWidth);
      const header = { bottom: inner.top + GRID_PITCH, left: left - GRID_PITCH, right: left + group.headerWidth + GRID_PITCH, top: top - GRID_PITCH };
      if (left >= outer.left && top >= outer.top && right <= outer.right && inner.bottom <= outer.bottom && !segments.some(([a, b]) => segmentHitsRect(a, b, header))) {
        result = { ...kept, height: inner.bottom - top, width: right - left, x: (left + right) / 2, y: (top + inner.bottom) / 2 };
      }
    }
    visible.set(group.id, result);
    boxes.set(group.id, boxOf(result));

    return [];
  };
  for (const group of drawing.subgraphs) {
    if (group.parent === undefined) {
      visit(group);
    }
  }

  return drawing.subgraphs.flatMap(({ id }) => visible.get(id) ?? []);
}

/** Hide closed branches without moving a single node or rerouting any surviving link. */
export function foldedMap(drawing: GraphDrawing, folds: Folds, expanded: ReadonlySet<string>): GraphDrawing {
  const visible = (id: string): boolean => {
    const hub = folds.owner.get(id);

    return hub === undefined || expanded.has(hub);
  };
  const nodes = drawing.nodes.filter((node) => visible(node.id));
  if (nodes.length === drawing.nodes.length) {
    return drawing;
  }
  const edges = withHops(drawing.edges.filter(({ from, to }) => visible(from) && visible(to)));

  return { ...drawing, edges, nodes, subgraphs: visibleGroups(drawing, nodes, edges) };
}

/** Fit the visible drawing, including links that travel beyond their endpoints. */
export function visibleBounds(drawing: GraphDrawing): Rect {
  const boxes = [...drawing.nodes, ...drawing.subgraphs].map((node) => boxOf(node));
  for (const edge of drawing.edges) {
    for (const { x, y } of edge.points) {
      boxes.push({ bottom: y, left: x, right: x, top: y });
    }
  }

  return enclosing(boxes, 2 * GRID_PITCH);
}

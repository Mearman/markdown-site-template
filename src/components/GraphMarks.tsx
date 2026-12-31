import type { JSX, KeyboardEvent, MouseEvent } from 'react';

import { KIND_BODIES, outlineDetail, outlineOf, polygonData } from '../lib/graph-bodies';
import type { NodeKind } from '../lib/graph-kinds';
import {
  LABEL_SIZE,
  LINE_HEIGHT,
  SUBGRAPH_CORNER_RADIUS,
  SUBGRAPH_HEADER_BASELINE,
  SUBGRAPH_HEADER_INSET_X,
} from '../lib/graph-typography';
import { hoppedPathData } from '../lib/graph-hops';
import { KIND_NAMES } from '../lib/graph-markers';
import type { Point } from '../lib/routing';
import { describeEdge, describeNode } from '../lib/graph-selection';
import type { Related, Selected } from '../lib/graph-selection';
import {
  body,
  bodyDetail,
  edge,
  edgeHit,
  edgeItem,
  node,
  nodeText,
  subgraph,
  subgraphBox,
  subgraphMergedFill,
  subgraphNodeBody,
  subgraphNodeHeaderHit,
  subgraphNodeHit,
  subgraphNodeText,
  subgraphText,
} from '../styles/graph-viewer.css';

/* No client directive and no hooks, so the site map's client viewer and the server-rendered local panel draw with the same marks. */

/** One node of the drawing, already placed: the centre and size of its body's bounding box. */
export interface DrawnNode {
  readonly height: number;
  readonly id: string;
  readonly kind: NodeKind;
  readonly label: string;
  readonly lines: readonly string[];
  readonly url: string;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** One subgraph of the drawing, already placed: the bounding box, header box, optional merged node, label, and direct children. */
export interface DrawnSubgraph {
  readonly headerHeight: number;
  readonly headerWidth: number;
  readonly height: number;
  readonly id: string;
  readonly label: string;
  readonly node?: string;
  readonly nodes: readonly string[];
  readonly parent?: string;
  readonly subgraphs: readonly string[];
  readonly url: string;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** One edge of the drawing, already routed: an octilinear polyline from the outline of the `from` node's body to the outline of the `to` node's body, and the crossings along it where it hops another edge. */
export interface DrawnEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly points: readonly Point[];
  readonly hops: readonly Point[];
}

interface GraphMarksProps {
  /* The node of the page being read, marked as the current page; undefined on the site map, which has no page of its own in the graph. */
  readonly current: string | undefined;
  readonly edges: readonly DrawnEdge[];
  readonly nodes: readonly DrawnNode[];
  /* Placed subgraphs, ordered outermost-first. */
  readonly subgraphs?: readonly DrawnSubgraph[];
  /* Called on a click on any node before the browser follows its link; undefined where clicks need no handling. React types an SVG link's events as an HTML anchor's. */
  readonly onNodeClick: ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined;
  /* Selection, where the drawing offers it: each node and edge is then a toggle button rather than a link. Undefined draws every node as a link to its page, as the server renders it and as the panel under an article always is. */
  readonly interaction: Interaction | undefined;
}

/** What the marks need to draw a selection and report a choice. */
export interface Interaction {
  /* Describe all neighbours, including those folded under the selected node. */
  readonly complete?: Pick<GraphMarksProps, 'edges' | 'nodes'>;
  /* The selected node or edge, or undefined for none. */
  readonly selected: Selected | undefined;
  /* What the selection relates, or undefined for no selection. */
  readonly related: Related | undefined;
  /* Ancestor subgraphs of related nodes, or undefined for no selection. */
  readonly relatedSubgraphs?: ReadonlySet<string> | undefined;
  /* Called when a node or edge is chosen by pointer or keyboard; the caller decides whether that selects it or clears it. A pointer choice passes its event, so the caller can ignore one that ended a pan. */
  readonly onChoose: (item: Selected, event: MouseEvent<SVGGElement> | undefined) => void;
}

/* Whether a key press chooses a button: Enter or Space, as for any button. */
const choosesButton = (event: KeyboardEvent<SVGGElement>): boolean => event.key === 'Enter' || event.key === ' ';

/* An item's part in a selection: "true" when it is related, "false" when there is a selection it is not part of, and nothing without one. */
const relation = (related: ReadonlySet<string> | undefined, id: string): 'false' | 'true' | undefined => (related === undefined ? undefined : related.has(id) ? 'true' : 'false');

const HALF = 2;
/* How far below a line's centre its baseline sits, as a share of the type size: the site's sans-serif type centres on its x-height. */
const BASELINE_DROP = 0.35;

function orderedSubgraphs(groups: readonly DrawnSubgraph[]): readonly DrawnSubgraph[] {
  const byId = new Map(groups.map((group) => [group.id, group] as const));
  const depthOf = (group: DrawnSubgraph): number => {
    let depth = 0;
    let current = group.parent;
    while (current !== undefined && depth < groups.length) {
      depth += 1;
      current = byId.get(current)?.parent;
    }

    return depth;
  };

  return [...groups].sort((a, b) => depthOf(a) - depthOf(b));
}

/**
 * The subgraphs, routed edges and placed nodes of a graph drawing. Without `interaction` each node is a real link to its page, so the drawing works with scripts off and every node is reachable with the keyboard; with it each node and edge is a toggle button that selects it, and the caller offers the way to the page.
 * @param props - The placed nodes, subgraphs, routed edges, the current page's node, a click handler for the links and the selection, if any.
 * @returns The marks, to sit inside an SVG whose view box covers the drawing.
 */
export function GraphMarks(props: GraphMarksProps): JSX.Element {
  const { current, edges, interaction, nodes, onNodeClick, subgraphs = [] } = props;
  const nodeById = new Map(nodes.map((item) => [item.id, item] as const));
  const mergedNodes = new Set(subgraphs.flatMap((group) => (group.node === undefined ? [] : [group.node])));
  const complete = interaction?.complete ?? props;
  const names = new Map(complete.nodes.map((item) => [item.id, `${item.label} (${KIND_NAMES[item.kind]})`] as const));
  const nameOf = (id: string): string => {
    const name = names.get(id);
    if (name === undefined) {
      throw new Error(`an edge ends at ${id}, which is not in the drawing`);
    }

    return name;
  };
  const isSelected = (item: Selected): boolean => interaction?.selected?.kind === item.kind && interaction.selected.id === item.id;
  const keyChoose = (item: Selected) => (event: KeyboardEvent<SVGGElement>): void => {
    if (choosesButton(event)) {
      event.preventDefault();
      interaction?.onChoose(item, undefined);
    }
  };

  return (
    <>
      {orderedSubgraphs(subgraphs).map((group) => {
        const left = group.x - group.width / HALF;
        const top = group.y - group.height / HALF;
        if (group.node === undefined) {
          return (
            <g
              aria-label={`${group.label} (Group)`}
              className={subgraph}
              data-parent={group.parent}
              data-related={relation(interaction?.relatedSubgraphs, group.id)}
              data-subgraph={group.id}
              data-url={group.url}
              key={group.id}
            >
              <rect className={subgraphBox} data-subgraph-box="" height={group.height} rx={SUBGRAPH_CORNER_RADIUS} width={group.width} x={left} y={top} />
              <text className={subgraphText} x={left + SUBGRAPH_HEADER_INSET_X} y={top + SUBGRAPH_HEADER_BASELINE}>
                {group.label}
              </text>
            </g>
          );
        }
        const item = nodeById.get(group.node);
        if (item === undefined) {
          throw new Error(`subgraph ${group.id} names unknown merged node ${group.node}`);
        }
        const outline = polygonData(outlineOf('rounded', group), true);
        const marks = (
          <>
            <path className={subgraphNodeHit} d={outline} />
            <path className={subgraphNodeBody[item.kind]} d={outline} data-body="subgraph" data-subgraph-box="" />
            <rect className={subgraphNodeHeaderHit} height={group.headerHeight} rx={SUBGRAPH_CORNER_RADIUS} width={group.headerWidth} x={left} y={top} />
            <text className={subgraphNodeText}>
              <tspan x={left + SUBGRAPH_HEADER_INSET_X} y={top + SUBGRAPH_HEADER_BASELINE}>
                {item.label}
              </tspan>
            </text>
          </>
        );
        const chosen: Selected = { id: item.id, kind: 'node' };

        return (
          <g
            aria-label={`${group.label} (Group)`}
            className={subgraph}
            data-parent={group.parent}
            data-related={relation(interaction?.relatedSubgraphs, group.id)}
            data-subgraph={group.id}
            data-url={group.url}
            key={group.id}
          >
            <rect className={subgraphMergedFill} height={group.height} rx={SUBGRAPH_CORNER_RADIUS} width={group.width} x={left} y={top} />
            {interaction === undefined ? (
              <a aria-current={item.id === current ? 'page' : undefined} className={node} data-kind={item.kind} data-node={item.id} href={item.url} onClick={onNodeClick}>
                <title>{nameOf(item.id)}</title>
                {marks}
              </a>
            ) : (
              <g
                aria-pressed={isSelected(chosen)}
                className={node}
                data-kind={item.kind}
                data-node={item.id}
                data-related={relation(interaction.related?.nodes, item.id)}
                onClick={(event) => {
                  event.stopPropagation();
                  interaction.onChoose(chosen, event);
                }}
                onKeyDown={keyChoose(chosen)}
                role="button"
                tabIndex={0}
              >
                <title>{nameOf(item.id)}</title>
                <desc>{describeNode(item.id, complete.edges, nameOf)}</desc>
                {marks}
              </g>
            )}
          </g>
        );
      })}
      {edges.map((route) => {
        const data = hoppedPathData(route.points, route.hops);
        const target = nodeById.get(route.to);
        if (target === undefined) {
          throw new Error(`an edge ends at ${route.to}, which is not in the drawing`);
        }
        if (interaction === undefined) {
          return <path className={edge[target.kind]} d={data} data-from={route.from} data-to={route.to} data-to-kind={target.kind} key={route.id} />;
        }
        const item: Selected = { id: route.id, kind: 'edge' };

        return (
          <g
            aria-label={describeEdge(route, nameOf)}
            aria-pressed={isSelected(item)}
            className={edgeItem}
            data-edge={route.id}
            data-related={relation(interaction.related?.edges, route.id)}
            key={route.id}
            onClick={(event) => {
              event.stopPropagation();
              interaction.onChoose(item, event);
            }}
            onKeyDown={keyChoose(item)}
            role="button"
            tabIndex={-1}
          >
            <path className={edgeHit} d={data} />
            <path className={edge[target.kind]} d={data} data-from={route.from} data-to={route.to} data-to-kind={target.kind} />
          </g>
        );
      })}
      {nodes.filter((item) => !mergedNodes.has(item.id)).map((item) => {
        const shape = KIND_BODIES[item.kind].outline;
        const { lines } = item;
        const firstLine = item.y - ((lines.length - 1) * LINE_HEIGHT) / HALF + BASELINE_DROP * LABEL_SIZE;
        const marks = (
          <>
            <path className={body[item.kind]} d={polygonData(outlineOf(shape, item), true)} data-body={shape} />
            {outlineDetail(shape, item).map((crease) => (
              <path className={bodyDetail[item.kind]} d={polygonData(crease, false)} key={polygonData(crease, false)} />
            ))}
            <text className={nodeText} textAnchor="middle">
              {lines.map((line, index) => (
                <tspan key={`${String(index)}:${line}`} x={item.x} y={firstLine + index * LINE_HEIGHT}>
                  {line}
                </tspan>
              ))}
            </text>
          </>
        );
        if (interaction === undefined) {
          return (
            <a aria-current={item.id === current ? 'page' : undefined} className={node} data-kind={item.kind} data-node={item.id} href={item.url} key={item.id} onClick={onNodeClick}>
              <title>{nameOf(item.id)}</title>
              {marks}
            </a>
          );
        }
        const chosen: Selected = { id: item.id, kind: 'node' };

        return (
          <g
            aria-pressed={isSelected(chosen)}
            className={node}
            data-kind={item.kind}
            data-node={item.id}
            data-related={relation(interaction.related?.nodes, item.id)}
            key={item.id}
            onClick={(event) => {
              event.stopPropagation();
              interaction.onChoose(chosen, event);
            }}
            onKeyDown={keyChoose(chosen)}
            role="button"
            tabIndex={0}
          >
            <title>{nameOf(item.id)}</title>
            <desc>{describeNode(item.id, complete.edges, nameOf)}</desc>
            {marks}
          </g>
        );
      })}
    </>
  );
}

import type { JSX } from 'react';

import { KIND_NAMES } from '../lib/graph-markers';
import { describeEdge, neighboursOf } from '../lib/graph-selection';
import type { Selected } from '../lib/graph-selection';
import { panel, panelActions, panelButton, panelItem, panelList, panelTitle } from '../styles/graph-viewer.css';

import type { DrawnEdge, DrawnNode } from './GraphMarks';

interface GraphSelectionPanelProps {
  readonly edges: readonly DrawnEdge[];
  readonly nodes: readonly DrawnNode[];
  readonly selected: Selected;
  readonly group?: { readonly count: number; readonly expanded: boolean; readonly toggle: () => void } | undefined;
  /* Selects another node or edge, or with undefined clears the selection. */
  readonly onSelect: (item: Selected | undefined) => void;
}

/**
 * What the site map's selection connects to, beside the map: for a node, a link to its page and a button for each link it has, which selects that link; for a link, each of its two ends with a button that selects the node and a link to its page. This is how a selected node reaches its page, and how a keyboard reaches each link.
 * @param props - The drawing's nodes and edges, the selection and how to change it.
 * @returns The panel, announced politely as the selection changes.
 * @throws Error - when the selection names a node or edge the drawing lacks.
 */
export function GraphSelectionPanel(props: GraphSelectionPanelProps): JSX.Element {
  const { edges, group, nodes, onSelect, selected } = props;
  const byId = new Map(nodes.map((item) => [item.id, item] as const));
  const nodeOf = (id: string): DrawnNode => {
    const found = byId.get(id);
    if (found === undefined) {
      throw new Error(`the selection names ${id}, which is not in the drawing`);
    }

    return found;
  };
  const nameOf = (id: string): string => `${nodeOf(id).label} (${KIND_NAMES[nodeOf(id).kind]})`;
  const end = (id: string): JSX.Element => (
    <li className={panelItem} key={id}>
      <button
        className={panelButton}
        onClick={() => {
          onSelect({ id, kind: 'node' });
        }}
        type="button"
      >
        {nameOf(id)}
      </button>
      <a href={nodeOf(id).url}>open</a>
    </li>
  );

  let content: JSX.Element;
  if (selected.kind === 'node') {
    const item = nodeOf(selected.id);
    const neighbours = neighboursOf(item.id, edges, nameOf);
    content = (
      <>
        <p className={panelTitle}>{nameOf(item.id)}</p>
        <p className={panelActions}>
          <a href={item.url}>Open its page</a>
        </p>
        {group && (
          <button aria-expanded={group.expanded} className={panelButton} onClick={group.toggle} type="button">
            {group.expanded ? 'Collapse' : 'Expand'} {group.count} grouped {group.count === 1 ? 'node' : 'nodes'}
          </button>
        )}
        <p>{neighbours.length === 0 ? 'Linked to nothing else on the map.' : `Linked to ${String(neighbours.length)}; choose one to select its link:`}</p>
        <ul className={panelList}>
          {neighbours.map((neighbour) => (
            <li className={panelItem} key={neighbour.edge}>
              <button aria-label={`Select the link to ${nameOf(neighbour.node)}`} className={panelButton} onClick={() => {
                  onSelect({ id: neighbour.edge, kind: 'edge' });
                }} type="button">
                {nameOf(neighbour.node)}
              </button>
              <a href={nodeOf(neighbour.node).url}>open</a>
            </li>
          ))}
        </ul>
      </>
    );
  } else {
    const link = edges.find((candidate) => candidate.id === selected.id);
    if (link === undefined) {
      throw new Error(`the selection names the edge ${selected.id}, which is not in the drawing`);
    }
    content = (
      <>
        <p className={panelTitle}>{describeEdge(link, nameOf)}</p>
        <ul className={panelList}>{[link.from, link.to].map(end)}</ul>
      </>
    );
  }

  return (
    <aside aria-label="Selected on the map" aria-live="polite" className={panel}>
      {content}
      <p className={panelActions}>
        <button
          className={panelButton}
          onClick={() => {
            onSelect(undefined);
          }}
          type="button"
        >
          Clear selection
        </button>
      </p>
    </aside>
  );
}

import { useId, useMemo } from 'react';
import type { JSX } from 'react';

import type { GraphDrawing } from '../lib/graph-drawing-view';
import { BADGE_HEIGHT, FOLD_INSET, badgeBoxes } from '../lib/graph-fold-badges';
import type { FoldHub } from '../lib/graph-fold-badges';
import type { Related } from '../lib/graph-selection';
import { foldBadge, foldButton, foldCount, foldFrame, foldList, foldStatus, foldTools } from '../styles/graph-viewer.css';

export interface GroupControls {
  readonly drawing: GraphDrawing;
  readonly hubs: readonly FoldHub[];
  readonly expanded: ReadonlySet<string>;
  readonly hidden: number;
  readonly related: Related | undefined;
  readonly toggle: (id: string, pointer: boolean) => void;
  readonly toggleAll: (open: boolean) => void;
}

function caption(hub: FoldHub, open: boolean): string {
  return `${open ? 'Collapse' : 'Expand'} ${String(hub.count)} ${hub.count === 1 ? 'node' : 'nodes'} grouped with ${hub.label}`;
}

/** Global controls stay reachable even when a hub is off screen. */
export function FoldTools({ controls, fit }: { readonly controls: GroupControls; readonly fit: () => void }): JSX.Element {
  const { hidden, hubs, expanded, toggle, toggleAll } = controls;
  const list = useId();
  const expand = (open: boolean): void => {
    toggleAll(open);
    fit();
  };

  return (
    <div aria-label="Map groups" className={foldTools} role="group">
      <button popoverTarget={list} type="button">Groups ({hubs.length})</button>
      <ul aria-label="Groups by size" className={foldList} id={list} popover="auto">
        {hubs.map((hub) => {
          const open = expanded.has(hub.id);

          return (
            <li key={hub.id}>
              <button
                aria-expanded={open}
                aria-label={caption(hub, open)}
                onClick={() => {
                  toggle(hub.id, false);
                  fit();
                }}
                popoverTarget={list}
                popoverTargetAction="hide"
                type="button"
              >
                <strong>{open ? '−' : '+'}{hub.count}</strong>{hub.label}
              </button>
            </li>
          );
        })}
      </ul>
      <span aria-live="polite" className={foldStatus}>{hidden} hidden</span>
      <button disabled={hidden === 0} onClick={() => { expand(true); }} type="button">Expand all</button>
      <button disabled={!hubs.some(({ id }) => expanded.has(id))} onClick={() => { expand(false); }} type="button">Collapse all</button>
      <button onClick={fit} type="button">Fit map</button>
    </div>
  );
}

const CORNER = 6;

/** A disclosure attached to each hub. Keep the node itself available for selection. */
export function GraphFolds({ controls, scale }: { readonly controls: GroupControls; readonly scale: number }): JSX.Element {
  const { drawing, expanded, hubs, related, toggle } = controls;
  const boxes = useMemo(() => badgeBoxes(drawing, hubs, scale), [drawing, hubs, scale]);

  return (
    <>
      {hubs.map((hub) => {
        const open = expanded.has(hub.id);
        const title = caption(hub, open);
        const box = boxes.get(hub.id);
        const width = box ? (box.right - box.left) * scale : 0;

        return (
          <g data-related={related?.nodes.has(hub.id)} key={hub.id}>
            {!open && (
              <rect
                className={foldFrame}
                height={hub.height + 2 * FOLD_INSET}
                rx={CORNER}
                width={hub.width + 2 * FOLD_INSET}
                x={hub.x - hub.width / 2 - FOLD_INSET}
                y={hub.y - hub.height / 2 - FOLD_INSET}
              />
            )}
            {box && (
              <g
                aria-expanded={open}
                aria-label={title}
                className={foldButton}
                data-fold={hub.id}
                onClick={(event) => {
                  event.stopPropagation();
                  toggle(hub.id, true);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle(hub.id, false);
                  }
                }}
                role="button"
                tabIndex={0}
                transform={`translate(${String(box.left)} ${String(box.top)}) scale(${String(1 / scale)})`}
              >
                <title>{title}</title>
                <rect className={foldBadge} height={BADGE_HEIGHT} rx={CORNER} width={width} />
                <text className={foldCount} dominantBaseline="central" textAnchor="middle" x={width / 2} y={BADGE_HEIGHT / 2}>{open ? '−' : '+'}{hub.count}</text>
              </g>
            )}
          </g>
        );
      })}
    </>
  );
}

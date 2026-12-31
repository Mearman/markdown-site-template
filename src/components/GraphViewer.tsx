'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { JSX, MouseEvent, PointerEvent } from 'react';

import { MIN_FOLDED_NODES, foldedMap, foldsOf, visibleBounds } from '../lib/graph-fold';
import { grow } from '../lib/routing';
import type { Point, Rect } from '../lib/routing';
import { relatedSubgraphs, relatedTo } from '../lib/graph-selection';
import type { Selected } from '../lib/graph-selection';
import { surface } from '../styles/graph-viewer.css';

import { FoldTools, GraphFolds } from './GraphFolds';
import type { GroupControls } from './GraphFolds';
import { GraphMarks } from './GraphMarks';
import type { DrawnEdge, DrawnNode, DrawnSubgraph } from './GraphMarks';
import { GraphSelectionPanel } from './GraphSelectionPanel';
import { useBrowserGraph } from './use-browser-graph';

/* Whether the page is running in a browser, for `useSyncExternalStore`: false while rendering on the server and hydrating, true after, and it never changes, so there is nothing to subscribe to. */
const subscribeToNothing = (): (() => void) => () => undefined;
const onClient = (): boolean => true;
const onServer = (): boolean => false;

interface GraphViewerProps {
  readonly edges: readonly DrawnEdge[];
  readonly height: number;
  /** The fewest nodes a hub may hide; defaults to `MIN_FOLDED_NODES`. */
  readonly minimumFold?: number;
  readonly nodes: readonly DrawnNode[];
  readonly subgraphs?: readonly DrawnSubgraph[];
  readonly width: number;
}

interface View {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

interface Gesture {
  readonly startDistance: number;
  readonly startView: View;
  readonly startX: number;
  readonly startY: number;
}

const MIN_ZOOM = 0.2;
/* The least the most zoomed view magnifies the fitted drawing by (`clampZoom`). */
const MAX_ZOOM = 4;
const CLICK_SLOP = 4;
const WHEEL_SCALE = 400;
const HALF = 2;
const GROUP_MARGIN = 32;
const MAX_MARGIN_SHARE = 0.25;

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * The surface's map from its viewBox, the units the view is in, to client CSS pixels at the fitted view; its uniform scale is CSS pixels per drawing unit.
 * @param element - The rendered graph surface.
 * @returns The surface's screen transform.
 * @throws When the surface is not rendered, so has no screen transform.
 */
function screenOf(element: SVGSVGElement): DOMMatrix {
  const matrix = element.getScreenCTM();
  if (matrix === null) {
    throw new Error('the graph surface is not rendered, so it has no screen transform');
  }

  return matrix;
}

/**
 * A client point in the drawing's units, which the view's translation is in.
 * @param element - The rendered graph surface.
 * @param client - The point in client CSS pixels.
 * @returns The point in the surface's viewBox units.
 */
function toDrawing(element: SVGSVGElement, client: Point): Point {
  const point = new DOMPoint(client.x, client.y).matrixTransform(screenOf(element).inverse());

  return { x: point.x, y: point.y };
}

/**
 * A zoom kept between the least and the most the view allows. The most zoomed view shows the drawing at least at its own size, one drawing unit to a CSS pixel, so node labels reach their full drawn size in CSS pixels however small the window the whole map is fitted to.
 * @param k - The zoom asked for, as a multiple of the fitted view.
 * @param element - The rendered graph surface.
 * @returns The zoom to use.
 */
function clampZoom(k: number, element: SVGSVGElement): number {
  return Math.min(Math.max(MAX_ZOOM, 1 / screenOf(element).a), Math.max(MIN_ZOOM, k));
}

interface SurfaceProps {
  readonly children: JSX.Element;
  readonly controls: GroupControls | undefined;
  readonly frame: Rect;
  readonly onClear: () => void;
  readonly selected: Selected | undefined;
  readonly onGesture: (moved: boolean) => void;
}

/* Panning and zooming update the transform alone. The marks are children
   from the parent, so a pointer move never rebuilds the whole SVG tree. */
function GraphSurface({ children, controls, frame, onClear, onGesture, selected }: SurfaceProps): JSX.Element {
  const [view, setView] = useState<View>({ k: 1, x: 0, y: 0 });
  /* Follow the visible bounds until the reader pans or zooms. From that
     point, opening a branch must leave the spot under the pointer still. */
  const [manual, setManual] = useState<Rect>();
  const [size, setSize] = useState<DOMRectReadOnly>();
  const bounds = manual ?? frame;
  // Reserve room for the buttons in CSS pixels at the edge of a fitted map.
  const margin = controls && size ? Math.min(GROUP_MARGIN, Math.min(size.width, size.height) * MAX_MARGIN_SHARE) : 0;
  const fittedScale = size && margin > 0
    ? Math.min((size.width - 2 * margin) / (bounds.right - bounds.left), (size.height - 2 * margin) / (bounds.bottom - bounds.top))
    : 1;
  const { left, top, right, bottom } = grow(bounds, margin / fittedScale);
  const surfaceRef = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | undefined>(undefined);
  const fit = (): void => {
    setManual(undefined);
    setView({ k: 1, x: 0, y: 0 });
  };
  useEffect(() => {
    if (!surfaceRef.current || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => { setSize(entry?.contentRect); });
    observer.observe(surfaceRef.current);

    return () => { observer.disconnect(); };
  }, []);

  useEffect(() => {
    const element = surfaceRef.current;
    if (element === null) {
      return undefined;
    }
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const anchor = toDrawing(element, { x: event.clientX, y: event.clientY });
      setManual((current) => current ?? frame);
      setView((current) => {
        const k = clampZoom(current.k * Math.exp(-event.deltaY / WHEEL_SCALE), element);
        const ratio = k / current.k;

        return { k, x: anchor.x - (anchor.x - current.x) * ratio, y: anchor.y - (anchor.y - current.y) * ratio };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, [frame]);

  const begin = (event: PointerEvent<SVGSVGElement>): void => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [first, second] = [...pointers.current.values()];
    gesture.current = { startDistance: first !== undefined && second !== undefined ? distance(first, second) : 0, startView: view, startX: event.clientX, startY: event.clientY };
    onGesture(false);
  };
  const move = (event: PointerEvent<SVGSVGElement>): void => {
    const start = gesture.current;
    if (start === undefined || !pointers.current.has(event.pointerId)) {
      return;
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [first, second] = [...pointers.current.values()];
    if (first !== undefined && second !== undefined && start.startDistance > 0) {
      const k = clampZoom(start.startView.k * (distance(first, second) / start.startDistance), event.currentTarget);
      const ratio = k / start.startView.k;
      const anchor = toDrawing(event.currentTarget, { x: (first.x + second.x) / HALF, y: (first.y + second.y) / HALF });
      onGesture(true);
      setManual(manual ?? frame);
      setView({ k, x: anchor.x - (anchor.x - start.startView.x) * ratio, y: anchor.y - (anchor.y - start.startView.y) * ratio });

      return;
    }
    const dx = event.clientX - start.startX;
    const dy = event.clientY - start.startY;
    if (Math.abs(dx) + Math.abs(dy) > CLICK_SLOP) {
      const scale = screenOf(event.currentTarget).a;
      onGesture(true);
      setManual(manual ?? frame);
      setView({ k: start.startView.k, x: start.startView.x + dx / scale, y: start.startView.y + dy / scale });
    }
  };
  const end = (event: PointerEvent<SVGSVGElement>): void => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) {
      gesture.current = undefined;
    }
  };

  return (
    <>
      {controls && <FoldTools controls={controls} fit={fit} />}
      <svg
        aria-label="Map of the site: every page, topic, tag, repository and external link as a node, joined by the links between them. Select a node or a link to see what it connects to and to open its page. Drag to pan, scroll or pinch to zoom."
        className={surface}
        data-foldable={controls ? '' : undefined}
        data-selection={selected?.kind}
        onClick={onClear}
        onPointerCancel={end}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        ref={surfaceRef}
        viewBox={`${String(left)} ${String(top)} ${String(right - left)} ${String(bottom - top)}`}
      >
        <g transform={`translate(${String(view.x)} ${String(view.y)}) scale(${String(view.k)})`}>
          {children}
          {controls && <GraphFolds controls={controls} scale={fittedScale * view.k} />}
        </g>
      </svg>
    </>
  );
}

/**
 * The site's graph as a drawing that fills its container: using the complete server drawing until the worker finds a newer graph. As served, every node is a real link to its page. Once the page runs, a click, tap, Enter or Space on a node or edge selects it: it and everything it connects to stay bright, the rest dims, and a panel names its connections and links to its page. Choosing it again, Escape or a click on the background clears the selection. Dragging pans, the wheel and a two-finger pinch zoom, and a click that ends a drag or a pinch selects nothing.
 * @param props - The placed nodes, the routed edges and the extent of the drawing.
 * @returns The drawing.
 */
export function GraphViewer(props: GraphViewerProps): JSX.Element {
  const { edges: paths, height: h, minimumFold = MIN_FOLDED_NODES, nodes: boxes, subgraphs: groups, width: w } = props;
  const original = useMemo(() => ({ edges: paths, height: h, nodes: boxes, subgraphs: groups ?? [], width: w }), [paths, h, boxes, groups, w]);
  const drawing = useBrowserGraph(original);
  const suppress = useRef(false);
  /* The server renders every node as a link, which is what the map is with scripts off; once the page is running, nodes and edges become toggle buttons that select. */
  const running = useSyncExternalStore(subscribeToNothing, onClient, onServer);
  const folds = useMemo(() => foldsOf(drawing.edges, drawing.subgraphs, minimumFold), [drawing, minimumFold]);
  const hubs = useMemo(() => drawing.nodes.flatMap((node) => {
    const count = folds.counts.get(node.id);

    return count === undefined ? [] : [{ ...node, count }];
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en-GB')), [drawing, folds]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const visible = useMemo(() => running ? foldedMap(drawing, folds, expanded) : drawing, [drawing, expanded, folds, running]);
  const { edges, nodes, subgraphs } = visible;
  const frame = useMemo(() => visible === drawing
    ? { bottom: drawing.height, left: 0, right: drawing.width, top: 0 }
    : visibleBounds(visible), [drawing, visible]);
  const [choice, setSelected] = useState<Selected | undefined>(undefined);
  const selected = choice && (choice.kind === 'edge' ? edges : nodes).some((item) => item.id === choice.id) ? choice : undefined;
  const related = selected === undefined ? undefined : relatedTo(selected, edges);

  useEffect(() => {
    if (selected === undefined) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setSelected(undefined);
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [selected]);

  /* A click that ended a pan or a pinch chooses nothing. */
  const wasGesture = (): boolean => {
    const moved = suppress.current;
    suppress.current = false;

    return moved;
  };
  const choose = (item: Selected, event: MouseEvent<SVGGElement> | undefined): void => {
    if (event !== undefined && wasGesture()) {
      return;
    }
    setSelected((current) => (current?.kind === item.kind && current.id === item.id ? undefined : item));
  };

  const markGesture = (moved: boolean): void => {
    suppress.current = moved;
  };
  const clear = (): void => {
    if (!wasGesture()) {
      setSelected(undefined);
    }
  };
  /* The panel still lists every link. Reveal its branch when a reader
     chooses a connection that is currently hidden on the map. */
  const ownerOf = (item: Selected | undefined): string | undefined => {
    if (item?.kind === 'node') {
      return folds.owner.get(item.id);
    }
    const link = item && drawing.edges.find((edge) => edge.id === item.id);

    return link && (folds.owner.get(link.from) ?? folds.owner.get(link.to));
  };
  const select = (item: Selected | undefined): void => {
    const hub = ownerOf(item);
    if (hub !== undefined && !expanded.has(hub)) {
      setExpanded(new Set(expanded).add(hub));
    }
    setSelected(item);
  };
  const toggle = (id: string, pointer: boolean): void => {
    if (pointer && wasGesture()) {
      return;
    }
    const next = new Set(expanded);
    if (next.delete(id)) {
      if (ownerOf(selected) === id) {
        setSelected({ id, kind: 'node' });
      }
    } else {
      next.add(id);
    }
    setExpanded(next);
  };
  const controls: GroupControls | undefined = running && hubs.length ? {
    drawing: visible, expanded, hidden: drawing.nodes.length - nodes.length, hubs, related, toggle,
    toggleAll: (open) => {
      setExpanded(new Set(open ? folds.counts.keys() : []));
      setSelected(undefined);
    },
  } : undefined;
  const count = selected?.kind === 'node' ? folds.counts.get(selected.id) : undefined;

  return (
    <>
      <GraphSurface controls={controls} frame={frame} onClear={clear} onGesture={markGesture} selected={selected}>
        <GraphMarks
          current={undefined}
          edges={edges}
          interaction={running ? { complete: drawing, onChoose: choose, related, relatedSubgraphs: related === undefined ? undefined : relatedSubgraphs(related.nodes, subgraphs), selected } : undefined}
          nodes={nodes}
          onNodeClick={(event) => {
            if (suppress.current) {
              event.preventDefault();
              suppress.current = false;
            }
          }}
          subgraphs={subgraphs}
        />
      </GraphSurface>
      {selected && (
        <GraphSelectionPanel
          edges={drawing.edges}
          group={count !== undefined ? { count, expanded: expanded.has(selected.id), toggle: () => { toggle(selected.id, false); } } : undefined}
          nodes={drawing.nodes}
          onSelect={select}
          selected={selected}
        />
      )}
    </>
  );
}

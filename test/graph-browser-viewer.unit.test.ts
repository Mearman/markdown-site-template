// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GraphViewer } from '../src/components/GraphViewer';
import type { GraphReply, GraphRequest } from '../src/lib/graph-browser-update';
import type { GraphDrawing } from '../src/lib/graph-drawing-view';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const drawing: GraphDrawing = {
  edges: [{ from: 'a', hops: [], id: 'a>b', points: [{ x: 170, y: 100 }, { x: 230, y: 100 }], to: 'b' }],
  height: 200,
  nodes: [
    { height: 56, id: 'a', kind: 'tag', label: 'Alpha', lines: ['Alpha'], url: '/tags/a/', width: 140, x: 100, y: 100 },
    { height: 56, id: 'b', kind: 'tag', label: 'Beta', lines: ['Beta'], url: '/tags/b/', width: 140, x: 300, y: 100 },
  ],
  subgraphs: [],
  width: 400,
};

const instances: StubWorker[] = [];
class StubWorker {
  onmessage?: (event: MessageEvent<GraphReply>) => void;

  onerror?: () => void;

  readonly postMessage = vi.fn<(request: GraphRequest) => void>();

  readonly terminate = vi.fn<() => void>();

  constructor() {
    instances.push(this);
  }
}

function mount() {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => { root.render(createElement(GraphViewer, drawing)); });

  return { host, unmount: () => { act(() => { root.unmount(); }); } };
}

afterEach(() => {
  vi.unstubAllGlobals();
  instances.length = 0;
});

describe('the map while the browser worker runs', () => {
  it('renders real links before hydration and leaves the map interactive if workers cannot start', () => {
    expect(renderToStaticMarkup(createElement(GraphViewer, drawing))).toContain('href="/tags/a/"');
    vi.stubGlobal('Worker', vi.fn(function disabled() { throw new Error('disabled'); }));
    const { host, unmount } = mount();
    expect(host.querySelectorAll('[data-node][role="button"]')).toHaveLength(drawing.nodes.length);
    unmount();
  });

  it('ignores a stopped worker and clears a deleted selection when a later result arrives', () => {
    vi.stubGlobal('Worker', StubWorker);
    const { host, unmount } = mount();
    const [first] = instances;
    expect(first?.postMessage.mock.calls[0]?.[0].drawing).toEqual(drawing);
    act(() => {
      host.querySelector('[data-edge]')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    });
    expect(host.querySelector('svg')?.getAttribute('data-selection')).toBe('edge');
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(first?.terminate).toHaveBeenCalledOnce();
    const modified = Date.now();
    const reply = new MessageEvent<GraphReply>('message', { data: { drawing: { ...drawing, edges: [] }, modified } });
    act(() => { first?.onmessage?.(reply); });
    expect(host.querySelector('[data-edge]')).not.toBeNull();
    act(() => { instances[1]?.onmessage?.(reply); });
    expect(host.querySelector('[data-edge]')).toBeNull();
    expect(host.querySelector('svg')?.getAttribute('data-selection')).toBeNull();
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    expect(instances.at(-1)?.postMessage.mock.calls[0]?.[0]).toEqual(reply.data);
    unmount();
  });

  it('stops pending work on unmount', () => {
    vi.stubGlobal('Worker', StubWorker);
    const { unmount } = mount();
    unmount();
    expect(instances[0]?.terminate).toHaveBeenCalledOnce();
  });
});

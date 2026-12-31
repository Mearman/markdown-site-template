// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { DrawnEdge, DrawnNode } from '../src/components/GraphMarks';
import { GraphViewer } from '../src/components/GraphViewer';
import { describeEdge, describeNode, neighboursOf, relatedTo } from '../src/lib/graph-selection';
import { edge as edgeStyles } from '../src/styles/graph-viewer.css';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const SIZE = { height: 56, width: 224 };
const nodes: readonly DrawnNode[] = [
  { ...SIZE, id: 'post:a', kind: 'post', label: 'Alpha', lines: ['Alpha'], url: '/posts/a/', x: 200, y: 100 },
  { ...SIZE, id: 'tag:b', kind: 'tag', label: 'beta', lines: ['beta'], url: '/tags/b/', x: 600, y: 100 },
  { ...SIZE, id: 'topic:c', kind: 'topic', label: 'Gamma', lines: ['Gamma'], url: '/topics/c/', x: 600, y: 400 },
  { ...SIZE, id: 'page:d', kind: 'page', label: 'Delta', lines: ['Delta'], url: '/d/', x: 200, y: 400 },
];
const edges: readonly DrawnEdge[] = [
  { from: 'post:a', hops: [], id: 'post:a>tag:b', points: [{ x: 312, y: 100 }, { x: 488, y: 100 }], to: 'tag:b' },
  { from: 'tag:b', hops: [], id: 'tag:b>topic:c', points: [{ x: 600, y: 128 }, { x: 600, y: 372 }], to: 'topic:c' },
];
const names = new Map(nodes.map((item) => [item.id, item.label] as const));
const nameOf = (id: string): string => {
  const name = names.get(id);
  if (name === undefined) {
    throw new Error(`no node ${id}`);
  }

  return name;
};

describe('what a selection relates', () => {
  it('relates a node to itself, every edge at it and the node at the other end of each', () => {
    const related = relatedTo({ id: 'tag:b', kind: 'node' }, edges);

    expect([...related.nodes].sort()).toEqual(['post:a', 'tag:b', 'topic:c']);
    expect([...related.edges].sort()).toEqual(['post:a>tag:b', 'tag:b>topic:c']);
  });

  it('relates an edge to itself and its two ends only', () => {
    const related = relatedTo({ id: 'post:a>tag:b', kind: 'edge' }, edges);

    expect([...related.nodes].sort()).toEqual(['post:a', 'tag:b']);
    expect([...related.edges]).toEqual(['post:a>tag:b']);
  });

  it('describes what a node and an edge connect, naming the nodes in order', () => {
    expect(neighboursOf('tag:b', edges, nameOf).map((neighbour) => neighbour.node)).toEqual(['post:a', 'topic:c']);
    expect(describeNode('tag:b', edges, nameOf)).toBe('Linked to 2: Alpha; Gamma.');
    expect(describeNode('page:d', edges, nameOf)).toBe('Linked to nothing else on the map.');
    expect(describeEdge({ from: 'post:a', id: 'post:a>tag:b', to: 'tag:b' }, nameOf)).toBe('Link between Alpha and beta');
  });
});

describe('selecting on the site map', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(createElement(GraphViewer, { edges, height: 500, minimumFold: 1, nodes, width: 800 }));
      await Promise.resolve();
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  const element = (selector: string): Element => {
    const found = host.querySelector(selector);
    if (found === null) {
      throw new Error(`nothing matches ${selector}`);
    }

    return found;
  };
  const nodeElement = (id: string): Element => element(`[data-node="${id}"]`);
  const surface = (): Element => element('svg[aria-label^="Map of the site"]');
  const group = (): Element => element('[data-fold="tag:b"]');
  const tool = (name: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Map groups"] button')].find((button) => button.textContent === name);
    if (!found) {
      throw new Error(`missing tool: ${name}`);
    }

    return found;
  };
  const click = (target: Element): void => {
    act(() => {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };
  const press = (target: Element | Window, key: string): void => {
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    });
  };

  it('leaves the complete set of actual links available without scripts', () => {
    const html = renderToStaticMarkup(createElement(GraphViewer, { edges, height: 500, minimumFold: 1, nodes, width: 800 }));
    for (const node of nodes) {
      expect(html).toContain(`href="${node.url}"`);
    }
    expect(html).not.toContain('data-fold=');
  });

  it('shows every node when the hub would hide fewer than the default minimum', async () => {
    await act(async () => {
      root.render(createElement(GraphViewer, { edges, height: 500, nodes, width: 800 }));
      await Promise.resolve();
    });
    expect(host.querySelectorAll('[data-node]')).toHaveLength(nodes.length);
    expect(host.querySelector('[aria-expanded]')).toBeNull();
  });

  it('starts with single-link branches closed and keeps the hub and isolate on the map', () => {
    expect([...host.querySelectorAll('[data-node]')].map((item) => item.getAttribute('data-node'))).toEqual(['tag:b', 'page:d']);
    expect(host.querySelector('[data-edge]')).toBeNull();
    expect(group().getAttribute('aria-expanded')).toBe('false');
    expect(group().getAttribute('aria-label')).toBe('Expand 2 nodes grouped with beta');
    expect(nodeElement('tag:b').querySelector('desc')?.textContent).toBe('Linked to 2: Alpha (Post); Gamma (Topic).');
    expect(tool('Collapse all').disabled).toBe(true);
    press(group(), 'Enter');
    expect(group().getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelectorAll('[data-node]')).toHaveLength(nodes.length);
    expect(tool('Expand all').disabled).toBe(true);
    press(group(), ' ');
    expect(host.querySelector('[data-edge]')).toBeNull();
    click(group());
    expect(host.querySelectorAll('[data-edge]')).toHaveLength(edges.length);
    click(tool('Collapse all'));
    expect(group().getAttribute('aria-expanded')).toBe('false');
  });

  it('reveals a hidden edge from the panel and returns selection to its hub when closed', () => {
    click(nodeElement('tag:b'));
    const panelToggle = element('aside button[aria-expanded]');
    expect(panelToggle.textContent).toBe('Expand 2 grouped nodes');
    click(panelToggle);
    expect(group().getAttribute('aria-expanded')).toBe('true');
    click(panelToggle);
    expect(host.querySelector('[data-edge]')).toBeNull();
    click(element('button[aria-label="Select the link to Alpha (Post)"]'));
    expect(element('[data-edge="post:a>tag:b"]').getAttribute('aria-pressed')).toBe('true');
    click(group());
    expect(nodeElement('tag:b').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-edge]')).toBeNull();
    click(tool('Expand all'));
    expect(surface().hasAttribute('data-selection')).toBe(false);
  });

  it('provides the same controls by name when a count cannot fit on the map', () => {
    const menu = element('[aria-label="Groups by size"]');
    expect(tool('Groups (1)').getAttribute('popovertarget')).toBe(menu.id);
    const button = element('[popover] button');
    expect(button.getAttribute('aria-label')).toBe('Expand 2 nodes grouped with beta');
    click(button);
    expect(host.querySelectorAll('[data-node]')).toHaveLength(nodes.length);
    expect(button.getAttribute('aria-label')).toBe('Collapse 2 nodes grouped with beta');
    click(button);
    expect(host.querySelectorAll('[data-node]')).toHaveLength(2);
  });

  it('brings a folded node back with both links as soon as a second page cites it', () => {
    const second = { from: 'page:d', hops: [], id: 'page:d>topic:c', points: [{ x: 312, y: 400 }, { x: 488, y: 400 }], to: 'topic:c' };
    const other = { from: 'post:a', hops: [], id: 'post:a>page:d', points: [{ x: 200, y: 128 }, { x: 200, y: 372 }], to: 'page:d' };
    expect(host.querySelector('[data-node="topic:c"]')).toBeNull();
    act(() => {
      root.render(createElement(GraphViewer, { edges: [...edges, other, second], height: 500, minimumFold: 1, nodes, width: 800 }));
    });
    expect(nodeElement('topic:c').querySelector('desc')?.textContent).toBe('Linked to 2: beta (Tag); Delta (Page).');
    expect(host.querySelectorAll('[data-to="topic:c"]')).toHaveLength(2);
    expect(host.querySelector('[data-fold]')).toBeNull();
  });

  it('makes every expanded node a focusable toggle button with its name and what it connects to', () => {
    click(tool('Expand all'));
    const node = nodeElement('tag:b');

    expect(node.tagName.toLowerCase()).toBe('g');
    expect(node.getAttribute('role')).toBe('button');
    expect(node.getAttribute('tabindex')).toBe('0');
    expect(node.getAttribute('aria-pressed')).toBe('false');
    expect(node.querySelector('title')?.textContent).toBe('beta (Tag)');
    expect(node.querySelector('desc')?.textContent).toBe('Linked to 2: Alpha (Post); Gamma (Topic).');
    expect(host.querySelectorAll('[data-marker]')).toHaveLength(0);
    expect(node.querySelector('text')?.getAttribute('text-anchor')).toBe('middle');
    expect(host.querySelectorAll('[data-edge][role="button"]')).toHaveLength(edges.length);
  });

  it('colours every edge by its destination node kind rather than its source', () => {
    click(tool('Expand all'));
    const postToTag = element('[data-edge="post:a>tag:b"] path[data-from]');
    const tagToTopic = element('[data-edge="tag:b>topic:c"] path[data-from]');

    expect(postToTag.getAttribute('data-to-kind')).toBe('tag');
    expect(postToTag.classList.contains(edgeStyles.tag)).toBe(true);
    expect(postToTag.classList.contains(edgeStyles.post)).toBe(false);

    expect(tagToTopic.getAttribute('data-to-kind')).toBe('topic');
    expect(tagToTopic.classList.contains(edgeStyles.topic)).toBe(true);
    expect(tagToTopic.classList.contains(edgeStyles.tag)).toBe(false);
  });

  it('selects a node on a click, marking it, its edges and its neighbours and dimming the rest, and names them in a panel with a link to its page', () => {
    click(tool('Expand all'));
    click(nodeElement('tag:b'));

    expect(nodeElement('tag:b').getAttribute('aria-pressed')).toBe('true');
    expect(surface().getAttribute('data-selection')).toBe('node');
    expect(['post:a', 'tag:b', 'topic:c'].map((id) => nodeElement(id).getAttribute('data-related'))).toEqual(['true', 'true', 'true']);
    expect(nodeElement('page:d').getAttribute('data-related')).toBe('false');
    expect([...host.querySelectorAll('[data-edge]')].map((edge) => edge.getAttribute('data-related'))).toEqual(['true', 'true']);
    const panel = host.querySelector('aside[aria-label="Selected on the map"]');
    expect(panel?.querySelector('a[href="/tags/b/"]')?.textContent).toBe('Open its page');
    expect([...(panel?.querySelectorAll('li button') ?? [])].map((button) => button.textContent)).toEqual(['Alpha (Post)', 'Gamma (Topic)']);
  });

  it('selects an edge, marking only it and its two ends', () => {
    click(tool('Expand all'));
    click(element('[data-edge="post:a>tag:b"]'));

    expect(surface().getAttribute('data-selection')).toBe('edge');
    expect(host.querySelector('[data-edge="post:a>tag:b"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-edge="tag:b>topic:c"]')?.getAttribute('data-related')).toBe('false');
    expect(['post:a', 'tag:b', 'topic:c'].map((id) => nodeElement(id).getAttribute('data-related'))).toEqual(['true', 'true', 'false']);
  });

  it('selects and clears with Enter and Space on a focused node, and clears with Escape', () => {
    click(tool('Expand all'));
    press(nodeElement('post:a'), 'Enter');
    expect(nodeElement('post:a').getAttribute('aria-pressed')).toBe('true');
    press(nodeElement('post:a'), ' ');
    expect(nodeElement('post:a').getAttribute('aria-pressed')).toBe('false');
    press(nodeElement('post:a'), ' ');
    press(window, 'Escape');
    expect(surface().hasAttribute('data-selection')).toBe(false);
  });

  it('selects an edge from the panel, so the keyboard reaches every edge, and clears on a click on the background', () => {
    click(nodeElement('tag:b'));
    click(element('button[aria-label="Select the link to Gamma (Topic)"]'));
    expect(host.querySelector('[data-edge="tag:b>topic:c"]')?.getAttribute('aria-pressed')).toBe('true');
    click(surface());
    expect(surface().hasAttribute('data-selection')).toBe(false);
    expect(host.querySelector('aside')).toBeNull();
  });
});

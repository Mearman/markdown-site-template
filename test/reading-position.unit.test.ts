// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MobileProgress } from '../src/components/MobileProgress';
import { StickyHeadings } from '../src/components/StickyHeadings';
import type { OutlineEntry } from '../src/lib/trail';
import './support/mantine-dom';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const outline: readonly OutlineEntry[] = [
  { depth: 2, id: 'first', text: 'First' },
  { depth: 2, id: 'second', text: 'Second' },
];
const firstFlowTop = 600;
const secondFlowTop = 1800;
const reader = 5000;
const pinnedTop = 104;
const defaultWindowHeight = 1000;
const articleLength = 4000;
const articleLeft = 200;
const articleRight = 776;
const paragraphOffset = 40;

/* Long enough for Mantine's 180ms collapse animation, pointer rAF, and tail measurement. */
const settleMilliseconds = 250;

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, settleMilliseconds);
    });
  });
};

function rect(top: number, height: number, options: { readonly left?: number; readonly width?: number } = {}): DOMRect {
  const { left = 0, width = 0 } = options;

  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    toJSON: () => ({}),
    top,
    width,
    x: left,
    y: top,
  };
}

/**
 * A sticky heading: where it sits in the flow while the reader is above it, and pinned at a fixed distance below the top of the window once the reader has passed it, unless pinning is switched off for a measurement.
 */
function stickyHeading(id: string, flowTop: number): HTMLElement {
  const heading = document.createElement('h2');
  heading.id = id;
  heading.getBoundingClientRect = () => {
    const flowing = document.documentElement.dataset.measuring !== undefined;
    const top = flowing ? flowTop - window.scrollY : Math.max(pinnedTop, flowTop - window.scrollY);

    return rect(top, 0);
  };

  return heading;
}

describe('the pinned headings and the narrow-window progress bar', () => {
  const scrollTo = vi.fn<(options: Readonly<ScrollToOptions>) => void>();
  let container: HTMLElement;
  let article: HTMLElement;
  let body: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    article = document.createElement('article');
    body = document.createElement('div');
    body.setAttribute('data-article-body', '');
    const first = document.createElement('div');
    const second = document.createElement('div');
    first.dataset.headingSection = '';
    second.dataset.headingSection = '';
    first.append(stickyHeading('first', firstFlowTop));
    second.append(stickyHeading('second', secondFlowTop));
    body.append(first, second);
    article.append(container, body);
    article.getBoundingClientRect = () => rect(-window.scrollY, articleLength, { left: articleLeft, width: articleRight - articleLeft });
    document.body.append(article);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: reader });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: defaultWindowHeight });
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollTo });
    scrollTo.mockClear();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
    document.body.replaceChildren();
  });

  it('reserves the height of the destination heading for footnotes and their return links', () => {
    const title = document.createElement('h1');
    title.dataset.stickyTitle = '';
    article.prepend(title);
    const references = document.createElement('section');
    references.dataset.footnotes = '';
    const heading = document.createElement('h2');
    references.append(heading);
    body.append(references);
    const first = document.getElementById('first');
    if (first === null) {
      throw new Error('missing section heading');
    }
    first.getBoundingClientRect = () => rect(firstFlowTop, pinnedTop);
    heading.getBoundingClientRect = () => rect(secondFlowTop, paragraphOffset);
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(StickyHeadings, { outline })));
    });
    expect(first.parentElement?.style.getPropertyValue('--sticky-section-height')).toBe(`${String(pinnedTop)}px`);
    expect(references.style.getPropertyValue('--sticky-section-height')).toBe(`${String(paragraphOffset)}px`);
    act(() => {
      root.unmount();
    });
  });

  it('expands the narrow-window names when the bar is tapped, and a name closes them and jumps', async () => {
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(MobileProgress, { outline })));
    });
    const bar = container.querySelector<HTMLElement>('[data-progress-toggle]');
    const names = container.querySelector<HTMLElement>('#progress-names');
    const hidden = (): boolean => names?.firstElementChild instanceof HTMLElement && names.firstElementChild.style.display === 'none';
    expect(bar?.getAttribute('aria-expanded')).toBe('false');
    expect(hidden()).toBe(true);
    act(() => {
      bar?.click();
    });
    await settle();
    expect(bar?.getAttribute('aria-expanded')).toBe('true');
    expect(hidden()).toBe(false);
    act(() => {
      container.querySelector<HTMLElement>('[data-progress-name="first"]')?.click();
    });
    expect(scrollTo).toHaveBeenCalledWith({ top: firstFlowTop });
    expect(bar?.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      root.unmount();
    });
  });
});

const documentHeight = 10_000;
const lastTop = 9800;
const windowHeight = 768;
const line = 0;
const tailOutline: readonly OutlineEntry[] = [
  { depth: 2, id: 'first', text: 'First' },
  { depth: 2, id: 'last', text: 'Last' },
];

describe('the room after the last heading', () => {
  const scrollTo = vi.fn<(options: Readonly<ScrollToOptions>) => void>();
  let container: HTMLElement;
  let article: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    article = document.createElement('article');
    article.append(container, stickyHeading('first', firstFlowTop), stickyHeading('last', lastTop));
    article.getBoundingClientRect = () => rect(-reader, documentHeight, { left: articleLeft, width: articleRight - articleLeft });
    document.body.append(article);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: reader });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: windowHeight });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: documentHeight });
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: scrollTo });
    scrollTo.mockClear();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
    document.body.replaceChildren();
  });

  it('adds the room a heading in the last screenful needs to reach the reading line', async () => {
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(StickyHeadings, { outline: tailOutline })));
    });
    await settle();

    expect(article.style.getPropertyValue('--tail-space')).toBe(`${String(lastTop - line - (documentHeight - windowHeight))}px`);
    act(() => {
      root.unmount();
    });
  });

  it('scrolls to the heading the address names once there is room, instead of leaving it where the browser clamped it', async () => {
    window.history.replaceState(null, '', '#last');
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(StickyHeadings, { outline: tailOutline })));
    });
    await settle();

    expect(scrollTo).toHaveBeenCalledWith({ top: lastTop });
    act(() => {
      root.unmount();
    });
  });
});

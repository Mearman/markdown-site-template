// @vitest-environment jsdom
import { runInThisContext } from 'node:vm';

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { listOpenAttribute, timelineAddressScript } from '../src/lib/timeline-address';

const openAt = 600;
const scrollTo = vi.fn();
let scrollY = 0;

function click(href: string, init: MouseEventInit = {}): boolean {
  const link = document.createElement('a');
  link.href = href;
  document.body.append(link);
  const event = new MouseEvent('click', { bubbles: true, button: 0, cancelable: true, ...init });
  link.dispatchEvent(event);
  link.remove();

  return event.defaultPrevented;
}

function scrolledTo(top: number): void {
  scrollY = top;
  window.dispatchEvent(new Event('scroll'));
}

beforeAll(() => {
  vi.stubGlobal('CSS', { supports: () => true });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('scrollTo', scrollTo);
  Object.defineProperty(window, 'scrollY', { get: () => scrollY });
  const mark = document.createElement('span');
  mark.setAttribute(listOpenAttribute, '');
  mark.getBoundingClientRect = () => new DOMRect(0, openAt - scrollY);
  document.body.append(mark);
  /* The script is evaluated as the page would run it, from its own source text. */
  runInThisContext(timelineAddressScript({ path: '/', title: 'Home' }, { path: '/timeline/', title: 'Timeline' }));
});

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.dispatchEvent(new Event('wheel'));
  scrolledTo(0);
  scrollTo.mockClear();
});

describe('a click between the home and timeline addresses', () => {
  it('scrolls to where the list is open, with a history entry, and keeps the address on the way', () => {
    const entries = window.history.length;
    expect(click('/timeline/')).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'smooth', top: openAt });
    expect(window.history.length).toBe(entries + 1);
    scrolledTo(1);
    expect(window.location.pathname).toBe('/timeline/');
    scrolledTo(openAt);
    scrolledTo(0);
    expect(window.location.pathname).toBe('/');
  });

  it('names the page from the position, even where the address already matches it', () => {
    window.history.replaceState(null, '', '/timeline/');
    document.title = 'Home';
    scrolledTo(openAt);
    expect(document.title).toBe('Timeline');
  });

  it('follows the reader again once they take over', () => {
    click('/timeline/');
    window.dispatchEvent(new Event('touchstart'));
    scrolledTo(1);
    expect(window.location.pathname).toBe('/');
  });

  it('leaves other pages and modified clicks to the browser', () => {
    expect(click('/posts/')).toBe(false);
    expect(click('/timeline/', { metaKey: true })).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

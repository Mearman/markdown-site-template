// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Search } from '../src/components/Search';
import './support/mantine-dom';
import type { SearchHit } from '../src/lib/pagefind';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const hits: readonly SearchHit[] = [
  { excerpt: [{ match: false, text: 'an audit of ' }, { match: true, text: 'TempleOS' }], kind: 'post', title: 'First result', url: '/posts/first/' },
  { excerpt: [{ match: true, text: 'TempleOS' }], kind: 'topic', title: 'Second result', url: '/topics/second/' },
];

const pagefind = vi.hoisted(() => ({ loadPagefind: vi.fn(), searchSite: vi.fn() }));
vi.mock('../src/lib/pagefind', () => pagefind);

const assign = vi.fn<(url: string) => void>();

/* React tracks an input's value through the element's own property, so a change it notices is made through the prototype's setter, as a browser does for a keystroke. */
function type(input: HTMLInputElement, value: string): void {
  const setter: unknown = Reflect.get(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') ?? {}, 'set');
  if (typeof setter !== 'function') {
    throw new Error('an input has no value setter');
  }
  Reflect.apply(setter, input, [value]);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/* Runs an action under act and lets the promises it starts settle before the next assertion. */
async function settle(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

const frameMilliseconds = 50;

/* The combobox highlights an option on the next animation frame, once it is in the page, so a key pressed straight after typing needs that frame first. */
async function nextFrame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, frameMilliseconds);
    });
  });
}

describe('the search field', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    pagefind.loadPagefind.mockResolvedValue({});
    pagefind.searchSite.mockResolvedValue(hits);
    Object.defineProperty(window, 'location', { configurable: true, value: { assign } });
    assign.mockClear();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.replaceChildren();
  });

  async function search(query: string): Promise<HTMLInputElement> {
    await settle(() => {
      root.render(createElement(MantineProvider, null, createElement(Search)));
    });
    const input = container.querySelector('input');
    if (input === null) {
      throw new Error('the search field did not render');
    }
    await settle(() => {
      input.focus();
      type(input, query);
    });
    await nextFrame();

    return input;
  }

  it('lists the matches for what was typed, each with its kind and the matched words marked', async () => {
    await search('TempleOS');

    const options = [...container.querySelectorAll('[role="option"]')];
    expect(options.map((option) => option.querySelector('a')?.getAttribute('href'))).toEqual(['/posts/first/', '/topics/second/']);
    expect(container.querySelector('mark')?.textContent).toBe('TempleOS');
    expect(options[1]?.textContent).toContain('topic');
  });

  it('opens the first result on Enter and the one the arrow keys moved to otherwise', async () => {
    const input = await search('TempleOS');
    await settle(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Enter', key: 'Enter' }));
    });
    expect(assign).toHaveBeenLastCalledWith('/posts/first/');

    await settle(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'ArrowDown', key: 'ArrowDown' }));
    });
    await nextFrame();
    await settle(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Enter', key: 'Enter' }));
    });
    expect(assign).toHaveBeenLastCalledWith('/topics/second/');
  });

  it('links under the results to the same search on the search page', async () => {
    await search('Temple OS');

    expect(container.querySelector('a[href="/search/?q=Temple+OS"]')?.textContent).toBe('All results');
  });

  it('says there are no results for a query nothing matches', async () => {
    pagefind.searchSite.mockResolvedValue([]);
    await search('nothing');

    expect(container.querySelector('[role="status"]')?.textContent).toBe('No results');
  });

  it('says the index is missing when Pagefind cannot be loaded', async () => {
    pagefind.loadPagefind.mockRejectedValue(new Error('no index'));
    const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await search('TempleOS');

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('pnpm build');
    expect(failure).toHaveBeenCalled();
    failure.mockRestore();
  });

  it('closes the list and clears the field on Escape', async () => {
    const input = await search('TempleOS');
    await settle(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });

    expect(input.value).toBe('');
    expect(container.querySelector('[role="option"]')).toBeNull();
  });
});

// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SearchPage } from '../src/components/SearchPage';
import './support/mantine-dom';
import type { SearchHit } from '../src/lib/pagefind';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

function hit(url: string, kind: string): SearchHit {
  return { excerpt: [{ match: true, text: 'word' }], kind, title: `Title of ${url}`, url };
}

const pagefind = vi.hoisted(() => ({
  loadPagefind: vi.fn<() => Promise<unknown>>(),
  searchSite: vi.fn<(module: unknown, query: string, limit: number) => Promise<readonly SearchHit[] | undefined>>(),
}));
vi.mock('../src/lib/pagefind', () => pagefind);

/* Lets the promises a search starts settle before the next assertion. */
async function settle(action: () => void = () => undefined): Promise<void> {
  await act(async () => {
    action();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('the search page', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    pagefind.loadPagefind.mockResolvedValue({});
    pagefind.searchSite.mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.replaceChildren();
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/');
  });

  async function open(address: string): Promise<void> {
    window.history.replaceState(null, '', address);
    await settle(() => {
      root.render(createElement(MantineProvider, null, createElement(SearchPage)));
    });
    await settle();
  }

  const text = (): string => container.textContent;

  it('asks for a word or two when the address has no query, without searching', async () => {
    await open('/search/');

    expect(text()).toContain('Type a word or two');
    expect(pagefind.searchSite).not.toHaveBeenCalled();
    expect(container.querySelector('form[action="/search/"][method="get"] input[name="q"]')).not.toBeNull();
  });

  it('searches the query in the address, fills the field with it and lists each result with its kind, excerpt and address', async () => {
    pagefind.searchSite.mockResolvedValue([hit('/posts/one/', 'post'), hit('/topics/two/', 'topic')]);
    await open('/search/?q=agent+file');

    expect(pagefind.searchSite).toHaveBeenCalledWith({}, 'agent file', expect.any(Number));
    expect(container.querySelector<HTMLInputElement>('input[name="q"]')?.value).toBe('agent file');
    const links = [...container.querySelectorAll('li a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/posts/one/', '/topics/two/']);
    expect(links[1]?.textContent).toContain('topic');
    expect(links[1]?.textContent).toContain('word');
    expect(links[1]?.textContent).toContain('/topics/two/');
  });

  it('lists the pages of the section in the address first', async () => {
    pagefind.searchSite.mockResolvedValue([hit('/topics/two/', 'topic'), hit('/posts/one/', 'post')]);
    await open('/search/?q=agent&section=posts');

    expect([...container.querySelectorAll('li a')].map((link) => link.getAttribute('href'))).toEqual(['/posts/one/', '/topics/two/']);
  });

  it('ignores a section the site does not have', async () => {
    pagefind.searchSite.mockResolvedValue([hit('/topics/two/', 'topic'), hit('/secret/one/', 'post')]);
    await open('/search/?q=agent&section=secret');

    expect([...container.querySelectorAll('li a')].map((link) => link.getAttribute('href'))).toEqual(['/topics/two/', '/secret/one/']);
  });

  it('says so when nothing matches even a single word of the query', async () => {
    await open('/search/?q=agent+file');

    expect(text()).toContain('No results for "agent file".');
    expect(pagefind.searchSite.mock.calls.map((call) => call[1])).toEqual(['agent file', 'agent']);
  });

  it('drops the last word until something matches, and says which words matched', async () => {
    pagefind.searchSite.mockResolvedValueOnce([]).mockResolvedValueOnce([hit('/posts/one/', 'post')]);
    await open('/search/?q=agent+file+cannot');

    expect(pagefind.searchSite.mock.calls.map((call) => call[1])).toEqual(['agent file cannot', 'agent file']);
    expect(text()).toContain('No page has every word of "agent file cannot", so these match "agent file".');
    expect(container.querySelectorAll('li a')).toHaveLength(1);
  });

  it('keeps the query in the address on submit, without leaving the page, and drops the section', async () => {
    pagefind.searchSite.mockResolvedValue([hit('/posts/one/', 'post')]);
    await open('/search/?q=old&section=posts');
    const input = container.querySelector<HTMLInputElement>('input[name="q"]');
    const setter: unknown = Reflect.get(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') ?? {}, 'set');
    if (input === null || typeof setter !== 'function') {
      throw new Error('the field did not render');
    }
    await settle(() => {
      Reflect.apply(setter, input, ['new words']);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settle(() => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await settle();

    expect(window.location.pathname + window.location.search).toBe('/search/?q=new+words');
    expect(pagefind.searchSite.mock.calls.map((call) => call[1])).toContain('new words');
  });

  it('says the index is missing when Pagefind cannot be loaded', async () => {
    pagefind.loadPagefind.mockRejectedValue(new Error('no index'));
    const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('/search/?q=agent');

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('pnpm build');
    failure.mockRestore();
  });
});

// @vitest-environment jsdom
import { AppShell, MantineProvider } from '@mantine/core';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Nav } from '../src/components/Nav';
import { SiteNavbar } from '../src/components/SiteNavbar';
import type { SidebarEntry } from '../src/lib/sidebar';
import { navbarItem, navbarItemLabel, navbarSplitLink, navCurrent, navLink } from '../src/styles/layout.css';
import './support/mantine-dom';

/* The flag React reads to know it is under a harness that wraps updates in act. */
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const mockedPathname = vi.hoisted(() => ({ value: '/posts/' }));
vi.mock('next/navigation', () => ({ usePathname: (): string => mockedPathname.value }));

const topics: readonly SidebarEntry[] = [{ count: 3, depth: 0, href: '/topics/rust/', label: 'Rust', path: 'rust' }];
const tags: readonly SidebarEntry[] = [{ count: 2, depth: 0, href: '/tags/hooks/', label: '#hooks', path: 'hooks' }];

const expectedTopLinkCount = 6;
const expectedToggleCount = 2;
const settleMilliseconds = 250;

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, settleMilliseconds);
    });
  });
};

describe('Nav with topics and tags', () => {
  const html = renderToStaticMarkup(createElement(MantineProvider, null, createElement(Nav, { tags, topics })));
  const nav = /<nav[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';

  it('renders timeline, blog, pages, graph, topics and tags with the same link style and in order', () => {
    const anchors = [...nav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)];
    expect(anchors.map((match) => [match[1], match[2]])).toEqual([
      ['/timeline/', 'timeline'],
      ['/posts/', 'blog'],
      ['/pages/', 'pages'],
      ['/graph/', 'graph'],
      ['/topics/', 'topics'],
      ['/tags/', 'tags'],
    ]);
    for (const match of anchors) {
      expect(match[0]).toContain(navLink);
    }
  });

  it('gives topics and tags separate split toggles next to their root links', () => {
    expect(nav).toContain('data-drawer-trigger="topics"');
    expect(nav).toContain('data-drawer-trigger="tags"');
    expect(nav.indexOf('href="/topics/"')).toBeLessThan(nav.indexOf('data-drawer-trigger="topics"'));
    expect(nav.indexOf('data-drawer-trigger="topics"')).toBeLessThan(nav.indexOf('href="/tags/"'));
    expect(nav.indexOf('href="/tags/"')).toBeLessThan(nav.indexOf('data-drawer-trigger="tags"'));
  });

  it('keeps the topics and the tags in separate panels without redundant root links', () => {
    /* Each panel runs from its own id to the next panel's, since a Mantine Collapse wraps its content in elements of its own. */
    const topicsStart = html.indexOf('id="topics-panel"');
    const tagsStart = html.indexOf('id="tags-panel"');
    const topicsPanel = html.slice(topicsStart, tagsStart);
    const tagsPanel = html.slice(tagsStart);
    expect(topicsPanel).toContain('href="/topics/rust/"');
    expect(topicsPanel).not.toContain('href="/tags/hooks/"');
    expect(topicsPanel).not.toContain('All topics');
    expect(tagsPanel).toContain('href="/tags/hooks/"');
    expect(tagsPanel).not.toContain('href="/topics/rust/"');
    expect(tagsPanel).not.toContain('All tags');
  });

  it('starts closed, and says what the toggle controls', () => {
    expect(nav.match(/aria-expanded="false"/g)).toHaveLength(expectedToggleCount);
    expect(nav).toMatch(/aria-controls="topics-panel"/);
    expect(nav).toMatch(/aria-controls="tags-panel"/);
  });

  it('puts the expanding panel directly after the navigation, with the topic and tag links already in the page', () => {
    const after = html.slice(html.indexOf('</nav>'));
    expect(after.indexOf('data-drawer')).toBeGreaterThan(-1);
    expect(after).toContain('href="/topics/rust/"');
    expect(after).toContain('href="/tags/hooks/"');
    expect(after).toMatch(/id="topics-panel"/);
    expect(after).toMatch(/id="tags-panel"/);
  });

  it('keeps the panel hidden while it is closed', () => {
    const after = html.slice(html.indexOf('</nav>'));
    expect(after).toMatch(/display:none|hidden|inert/);
  });
});

describe('Nav split-button interaction', () => {
  let container: HTMLElement;

  beforeEach(() => {
    mockedPathname.value = '/posts/';
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('expands one drawer at a time via the chevron toggle and closes on Escape or outside press', async () => {
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(Nav, { tags, topics })));
    });

    const topicsTrigger = container.querySelector<HTMLButtonElement>('[data-drawer-trigger="topics"]');
    const tagsTrigger = container.querySelector<HTMLButtonElement>('[data-drawer-trigger="tags"]');
    const topicsPanel = container.querySelector<HTMLElement>('#topics-panel');
    const tagsPanel = container.querySelector<HTMLElement>('#tags-panel');

    expect(topicsTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(topicsPanel?.style.display).toBe('none');
    expect(tagsPanel?.style.display).toBe('none');

    act(() => {
      topicsTrigger?.click();
    });
    await settle();
    expect(topicsTrigger?.getAttribute('aria-expanded')).toBe('true');
    expect(topicsPanel?.style.display).not.toBe('none');
    expect(tagsTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(tagsPanel?.style.display).toBe('none');

    act(() => {
      tagsTrigger?.click();
    });
    await settle();
    expect(topicsTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(topicsPanel?.style.display).toBe('none');
    expect(tagsTrigger?.getAttribute('aria-expanded')).toBe('true');
    expect(tagsPanel?.style.display).not.toBe('none');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    await settle();
    expect(tagsTrigger?.getAttribute('aria-expanded')).toBe('false');
    expect(tagsPanel?.style.display).toBe('none');

    act(() => {
      topicsTrigger?.click();
    });
    await settle();
    expect(topicsTrigger?.getAttribute('aria-expanded')).toBe('true');

    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    await settle();
    expect(topicsTrigger?.getAttribute('aria-expanded')).toBe('false');

    act(() => {
      root.unmount();
    });
  });

  it('highlights the root topics link when inside a topic page', () => {
    mockedPathname.value = '/topics/rust/';
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(Nav, { tags, topics })));
    });

    const topicsRoot = container.querySelector<HTMLAnchorElement>('nav a[href="/topics/"]');
    const topicsTrigger = container.querySelector<HTMLButtonElement>('[data-drawer-trigger="topics"]');
    expect(topicsRoot?.classList.contains(navCurrent)).toBe(true);
    expect(topicsRoot?.hasAttribute('aria-current')).toBe(false);
    expect(topicsTrigger?.dataset.active).toBe('true');

    act(() => {
      root.unmount();
    });
  });
});

describe('SiteNavbar with uniform links and split buttons', () => {
  let container: HTMLElement;

  beforeEach(() => {
    mockedPathname.value = '/';
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('renders timeline, blog, pages, graph, topics and tags as uniform NavLinks without an Accordion', () => {
    const html = renderToStaticMarkup(
      createElement(MantineProvider, null, createElement(AppShell, null, createElement(SiteNavbar, { tags, topics }))),
    );
    const aside = /<nav[^>]*data-site-navbar[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[0] ?? '';

    expect(aside).not.toContain('mantine-Accordion');
    expect(aside).not.toContain('All topics');
    expect(aside).not.toContain('All tags');
    expect(aside.match(/aria-expanded="false"/g)).toHaveLength(expectedToggleCount);
    expect(aside).toContain('aria-controls="navbar-topics-panel"');
    expect(aside).toContain('aria-controls="navbar-tags-panel"');

    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(AppShell, null, createElement(SiteNavbar, { tags, topics }))));
    });

    const topLinks = [
      container.querySelector<HTMLAnchorElement>('a[href="/timeline/"]'),
      container.querySelector<HTMLAnchorElement>('a[href="/posts/"]'),
      container.querySelector<HTMLAnchorElement>('a[href="/pages/"]'),
      container.querySelector<HTMLAnchorElement>('a[href="/graph/"]'),
      container.querySelector<HTMLAnchorElement>('a[href="/topics/"]'),
      container.querySelector<HTMLAnchorElement>('a[href="/tags/"]'),
    ];
    expect(topLinks.filter((link) => link !== null)).toHaveLength(expectedTopLinkCount);
    for (const link of topLinks) {
      expect(link?.classList.contains(navbarItem)).toBe(true);
      expect(link?.querySelector('.mantine-NavLink-label')?.classList.contains(navbarItemLabel)).toBe(true);
    }
    expect(topLinks[4]?.classList.contains(navbarSplitLink)).toBe(true);
    expect(topLinks[5]?.classList.contains(navbarSplitLink)).toBe(true);

    act(() => {
      root.unmount();
    });
  });

  it('expands and collapses topics and tags panels independently and marks active section', async () => {
    mockedPathname.value = '/topics/rust/';
    const root = createRoot(container);
    act(() => {
      root.render(createElement(MantineProvider, null, createElement(AppShell, null, createElement(SiteNavbar, { tags, topics }))));
    });

    const topicsLink = container.querySelector<HTMLAnchorElement>('a[href="/topics/"]');
    const rustLink = container.querySelector<HTMLAnchorElement>('a[href="/topics/rust/"]');
    const topicsToggle = container.querySelector<HTMLButtonElement>('[data-split-toggle="topics"]');
    const tagsToggle = container.querySelector<HTMLButtonElement>('[data-split-toggle="tags"]');
    const topicsPanel = container.querySelector<HTMLElement>('#navbar-topics-panel');
    const tagsPanel = container.querySelector<HTMLElement>('#navbar-tags-panel');

    expect(topicsLink?.dataset.active).toBe('true');
    expect(topicsLink?.hasAttribute('aria-current')).toBe(false);
    expect(topicsToggle?.dataset.active).toBe('true');
    expect(rustLink?.getAttribute('aria-current')).toBe('page');
    /* The topic page's own section starts open, so its entry is visible; the other starts closed. */
    expect(topicsToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(topicsPanel?.style.display).not.toBe('none');
    expect(tagsToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(tagsPanel?.style.display).toBe('none');

    act(() => {
      topicsToggle?.click();
    });
    await settle();
    expect(topicsToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(topicsPanel?.style.display).toBe('none');
    expect(tagsToggle?.getAttribute('aria-expanded')).toBe('false');

    act(() => {
      tagsToggle?.click();
    });
    await settle();
    expect(topicsToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(tagsToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(tagsPanel?.style.display).not.toBe('none');

    act(() => {
      topicsToggle?.click();
    });
    await settle();
    expect(topicsToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(topicsPanel?.style.display).not.toBe('none');
    expect(tagsToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(tagsPanel?.style.display).not.toBe('none');

    act(() => {
      root.unmount();
    });
  });
});

describe('SiteNavbar on a topic or tag page, rendered on the server', () => {
  afterEach(() => {
    mockedPathname.value = '/posts/';
  });

  const render = (pathname: string): string => {
    mockedPathname.value = pathname;
    const html = renderToStaticMarkup(createElement(MantineProvider, null, createElement(AppShell, null, createElement(SiteNavbar, { tags, topics }))));

    return /<nav[^>]*data-site-navbar[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[0] ?? '';
  };
  const panel = (aside: string, kind: string): string => {
    const start = aside.indexOf(`id="navbar-${kind}-panel"`);
    const open = aside.lastIndexOf('<', start);

    return aside.slice(open, aside.indexOf('</div></div></div>', start));
  };
  const toggle = (aside: string, kind: string): string => /<button[^>]*>/.exec(aside.slice(aside.lastIndexOf('<button', aside.indexOf(`data-split-toggle="${kind}"`))))?.[0] ?? '';

  it('opens the tag section on a tag page with the tag entry marked as the page', () => {
    const aside = render('/tags/hooks/');

    expect(toggle(aside, 'tags')).toContain('aria-expanded="true"');
    expect(toggle(aside, 'topics')).toContain('aria-expanded="false"');
    expect(panel(aside, 'tags')).not.toMatch(/^<div[^>]*display:\s*none/);
    expect(panel(aside, 'tags')).toMatch(/aria-current="page"[^>]*href="\/tags\/hooks\/"|href="\/tags\/hooks\/"[^>]*aria-current="page"/);
    expect(panel(aside, 'topics')).toMatch(/^<div[^>]*display:\s*none/);
  });

  it('opens the topic section on a topic page', () => {
    const aside = render('/topics/rust/');

    expect(toggle(aside, 'topics')).toContain('aria-expanded="true"');
    expect(toggle(aside, 'tags')).toContain('aria-expanded="false"');
  });

  it('opens nothing on a page outside both sections', () => {
    expect(render('/posts/').match(/aria-expanded="true"/g)).toBeNull();
  });

  it('names each section and its panel for the view transition, once each', () => {
    const aside = render('/tags/hooks/');
    const names = [...aside.matchAll(/view-transition-name:\s*([^;"]+)/g)].map((match) => match[1]);

    expect(names).toHaveLength(2 * expectedToggleCount);
    expect(new Set(names).size).toBe(names.length);
  });

  it('leaves the narrow-window panel closed on a tag page, since it opens over the page', () => {
    mockedPathname.value = '/tags/hooks/';
    const html = renderToStaticMarkup(createElement(MantineProvider, null, createElement(Nav, { tags, topics })));

    expect(html.match(/aria-expanded="true"/g)).toBeNull();
    expect(html).not.toMatch(/view-transition-name/);
  });
});

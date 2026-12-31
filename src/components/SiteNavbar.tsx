'use client';

import { AccordionChevron, AppShell, Collapse, NavLink, ScrollArea, UnstyledButton } from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import type { ReactElement } from 'react';

import { isCurrent, navItems, navSections } from '../lib/nav';
import type { NavSection, NavSectionKind } from '../lib/nav';
import { collectionTransitionClass, openSections, viewTransitionName } from '../lib/sidebar';
import type { SidebarEntry } from '../lib/sidebar';
import { navbarItem, navbarItemLabel, navbarPanel, navbarSection, navbarSplit, navbarSplitLink, navbarSplitToggle, splitChevron } from '../styles/layout.css';

import { EntryLinks } from './EntryLinks';

const chevronSize = 14;
const childIndentRem = 1.5;

interface SiteNavbarProps {
  readonly tags: readonly SidebarEntry[];
  readonly topics: readonly SidebarEntry[];
}

interface SplitSectionProps {
  readonly entries: readonly SidebarEntry[];
  /* Whether the section holds the current page's entry or one it nests under, which opens it until the reader toggles it. */
  readonly holdsCurrent: boolean;
  readonly pathname: string | null;
  readonly section: NavSection;
}

function SplitSection(props: SplitSectionProps): ReactElement {
  const { entries, holdsCurrent, pathname, section } = props;
  /* A toggle holds for the page it was made on, so every page, server-rendered or reached in the client, starts from what its URL implies. */
  const [toggled, setToggled] = useState<{ readonly open: boolean; readonly path: string | null } | undefined>(undefined);
  const open = toggled?.path === pathname ? toggled.open : holdsCurrent;
  const current = isCurrent(pathname, section.href);
  const hasEntries = entries.length > 0;
  const panelId = `navbar-${section.kind}-panel`;
  /* Mantine animates the panel's height itself, so a reader who asks for less motion gets the list at once. */
  const reduceMotion = useReducedMotion();

  return (
    <div data-split-section={section.kind} style={{ viewTransitionClass: collectionTransitionClass, viewTransitionName: viewTransitionName(section.kind) }}>
      <div className={navbarSplit} data-split={section.kind}>
        <NavLink
          active={current}
          aria-current={pathname === section.href ? 'page' : undefined}
          classNames={{ label: navbarItemLabel, root: hasEntries ? `${navbarItem} ${navbarSplitLink}` : navbarItem }}
          component="a"
          href={section.href}
          label={section.label}
          variant="subtle"
        />
        {hasEntries ? (
          <UnstyledButton
            aria-controls={panelId}
            aria-expanded={open}
            aria-label={open ? `Collapse ${section.label}` : `Expand ${section.label}`}
            className={navbarSplitToggle}
            data-split-toggle={section.kind}
            {...(current ? { 'data-active': 'true' } : {})}
            onClick={() => {
              setToggled({ open: !open, path: pathname });
            }}
            type="button"
          >
            <AccordionChevron aria-hidden className={splitChevron} {...(open ? { 'data-rotate': 'true' } : {})} size={chevronSize} />
          </UnstyledButton>
        ) : null}
      </div>
      {hasEntries ? (
        <Collapse
          className={navbarPanel}
          expanded={open}
          id={panelId}
          keepMountedMode="display-none"
          style={{ viewTransitionClass: collectionTransitionClass, viewTransitionName: viewTransitionName(`${section.kind}/panel`) }}
          {...(reduceMotion ? { transitionDuration: 0 } : {})}
        >
          <EntryLinks baseIndentRem={childIndentRem} entries={entries} pathname={pathname} />
        </Collapse>
      ) : null}
    </div>
  );
}

/**
 * The navigation beside the page on wide windows, as a Mantine app shell navbar: fixed under the header and scrolling on its own, so it never moves with the article. All top-level items (timeline, blog, pages, graph, topics and tags) share one style in a single scrolling list, with topics and tags rendered as split buttons whose main link visits their index page and whose toggle expands or collapses their entries independently; on a tag or topic page the section holding that page's entry, or one it nests under, starts open, already in the server-rendered markup; every link stays in the page whether or not its list is open. Below tablet width this navbar is hidden and the row under the header is used instead.
 * @param props - The topic entries, with nested topics indented under their parents, and the tag entries.
 * @returns The navbar.
 */
export function SiteNavbar(props: SiteNavbarProps): ReactElement {
  const pathname = usePathname();
  const entriesByKind: Readonly<Record<NavSectionKind, readonly SidebarEntry[]>> = { tags: props.tags, topics: props.topics };
  const opened = openSections(pathname, entriesByKind);

  return (
    <AppShell.Navbar aria-label="Site" data-site-navbar="" visibleFrom="sm">
      <AppShell.Section component={ScrollArea} grow scrollbarSize={6} scrollbars="y" type="hover">
        <div className={navbarSection}>
          {navItems.map((item) => (
            <NavLink
              active={isCurrent(pathname, item.href)}
              aria-current={pathname === item.href ? 'page' : undefined}
              classNames={{ label: navbarItemLabel, root: navbarItem }}
              component="a"
              href={item.href}
              key={item.href}
              label={item.label}
              variant="subtle"
            />
          ))}
          {navSections.map((section) => (
            <SplitSection entries={entriesByKind[section.kind]} holdsCurrent={opened.includes(section.kind)} key={section.kind} pathname={pathname} section={section} />
          ))}
        </div>
      </AppShell.Section>
    </AppShell.Navbar>
  );
}

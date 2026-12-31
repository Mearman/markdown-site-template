'use client';

import { AccordionChevron, Anchor, Collapse, Group, UnstyledButton } from '@mantine/core';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { isCurrent, navItems, navSections } from '../lib/nav';
import type { NavSectionKind } from '../lib/nav';
import type { SidebarEntry } from '../lib/sidebar';
import { nav, navCurrent, navHost, navLink, navSplit, navSplitToggle, splitChevron, topicsPanel, topicsPanelList } from '../styles/layout.css';

import { EntryLinks } from './EntryLinks';

const chevronSize = 14;

interface NavProps {
  readonly tags: readonly SidebarEntry[];
  readonly topics: readonly SidebarEntry[];
}

/**
 * The narrow-window site navigation row, with timeline, blog, pages, graph, topics and tags styled identically and topics and tags presented as split buttons whose main link visits their index page and whose chevron toggle opens that list directly beneath the row over the page so opening it does not shift page content, one at a time, closing on Escape, on a tap outside, and on choosing a link; on wide windows this whole row is replaced by the navbar beside the page. The lists stay in the page whether or not a panel is open, so the links work without a script.
 * @param props - The topic entries, with nested topics indented under their parents, and the tag entries.
 * @returns The nav element and its expanding panels.
 */
export function Nav(props: NavProps): ReactElement {
  const pathname = usePathname();
  const entries: Readonly<Record<NavSectionKind, readonly SidebarEntry[]>> = { tags: props.tags, topics: props.topics };
  /* The panel is open for the page it was opened on, so choosing a link, which moves to another page, closes it without any handler on the link. */
  const [openOn, setOpenOn] = useState<{ readonly kind: NavSectionKind; readonly path: string | null } | undefined>(undefined);
  const openKind = openOn?.path === pathname ? openOn.kind : undefined;
  const open = openKind !== undefined;
  const column = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpenOn(undefined);
      }
    };
    const onPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && column.current?.contains(event.target) !== true) {
        setOpenOn(undefined);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);

    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <div className={navHost} ref={column}>
      <Group className={nav} component="nav" gap="lg">
        {navItems.map((item) => {
          const current = isCurrent(pathname, item.href);

          return (
            <Anchor aria-current={pathname === item.href ? 'page' : undefined} className={current ? `${navLink} ${navCurrent}` : navLink} href={item.href} key={item.href} underline="never">
              {item.label}
            </Anchor>
          );
        })}
        {navSections.map((section) => {
          const current = isCurrent(pathname, section.href);
          const expanded = openKind === section.kind;
          const hasEntries = entries[section.kind].length > 0;

          return (
            <span className={navSplit} data-split={section.kind} key={section.kind}>
              <Anchor aria-current={pathname === section.href ? 'page' : undefined} className={current ? `${navLink} ${navCurrent}` : navLink} href={section.href} underline="never">
                {section.label}
              </Anchor>
              {hasEntries ? (
                <UnstyledButton
                  aria-controls={`${section.kind}-panel`}
                  aria-expanded={expanded}
                  aria-label={expanded ? `Collapse ${section.label}` : `Expand ${section.label}`}
                  className={navSplitToggle}
                  data-drawer-trigger={section.kind}
                  data-split-toggle={section.kind}
                  {...(current ? { 'data-active': 'true' } : {})}
                  onClick={() => {
                    setOpenOn(expanded ? undefined : { kind: section.kind, path: pathname });
                  }}
                  type="button"
                >
                  <AccordionChevron aria-hidden className={splitChevron} {...(expanded ? { 'data-rotate': 'true' } : {})} size={chevronSize} />
                </UnstyledButton>
              ) : null}
            </span>
          );
        })}
      </Group>
      {navSections.map((section) =>
        entries[section.kind].length === 0 ? null : (
          <Collapse className={topicsPanel} data-drawer={section.kind} expanded={openKind === section.kind} id={`${section.kind}-panel`} key={section.kind} keepMountedMode="display-none">
            <div className={topicsPanelList}>
              <EntryLinks entries={entries[section.kind]} pathname={pathname} />
            </div>
          </Collapse>
        ),
      )}
    </div>
  );
}

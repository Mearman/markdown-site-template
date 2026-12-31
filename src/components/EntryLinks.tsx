'use client';

import { NavLink } from '@mantine/core';
import type { ReactElement } from 'react';

import type { SidebarEntry } from '../lib/sidebar';
import { navbarEntry, navbarEntryCount, navbarEntryLabel } from '../styles/layout.css';

/* How far each level of a nested topic is indented, in rem, and the default starting indent. */
const indentRem = 0.75;
const defaultBaseIndentRem = 0.75;

interface EntryLinksProps {
  /* Starting left padding in rem, so nested sidebar entries can align beneath their split-button label. */
  readonly baseIndentRem?: number;
  /* The entries, with nested topics carrying their depth. */
  readonly entries: readonly SidebarEntry[];
  /* The page the reader is on, which marks its entry. */
  readonly pathname: string | null;
}

/**
 * The links to each topic or tag entry, with the article count beside each entry and the page the reader is on marked. The navbar beside the page and the panel on narrow windows both list their topics and tags with it.
 * @param props - The component props, holding the entries, the current page and an optional base indent in rem.
 * @returns The links, one NavLink each.
 */
export function EntryLinks(props: EntryLinksProps): ReactElement {
  const { baseIndentRem = defaultBaseIndentRem, entries, pathname } = props;

  return (
    <>
      {entries.map((entry) => (
        <NavLink
          active={pathname === entry.href}
          aria-current={pathname === entry.href ? 'page' : undefined}
          classNames={{ label: navbarEntryLabel, root: navbarEntry, section: navbarEntryCount }}
          component="a"
          href={entry.href}
          key={entry.href}
          label={entry.label}
          rightSection={entry.count}
          style={{ paddingLeft: `${String(entry.depth * indentRem + baseIndentRem)}rem` }}
          variant="subtle"
        />
      ))}
    </>
  );
}

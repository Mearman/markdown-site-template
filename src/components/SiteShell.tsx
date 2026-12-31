'use client';

import { AppShell } from '@mantine/core';
import type { ReactElement, ReactNode } from 'react';

import { barHeight, header, mobileNav } from '../styles/layout.css';
import { vars } from '../styles/theme.css';

interface SiteShellProps {
  /* The page's main content. */
  readonly children: ReactNode;
  /* The contents of the header bar. */
  readonly headerContent: ReactNode;
  /* The narrow-window navigation row, shown above the content when the navbar is hidden. */
  readonly narrowNav: ReactNode;
  /* The navbar beside the page on wide windows. */
  readonly navbar: ReactNode;
}

/**
 * The page frame as a Mantine app shell: a fixed header, a fixed navbar that scrolls on its own beside the page from tablet width up, and the main area, which is the only thing the window scrolls. Below tablet width the navbar is hidden and the navigation row sits above the content.
 * @param props - The header contents, the navbar, the narrow-window navigation and the page content.
 * @returns The shell.
 */
export function SiteShell(props: SiteShellProps): ReactElement {
  return (
    <AppShell header={{ height: barHeight }} navbar={{ breakpoint: 'sm', collapsed: { mobile: true }, width: vars.space.navWidth }} padding={0}>
      <AppShell.Header className={header}>{props.headerContent}</AppShell.Header>
      {props.navbar}
      <AppShell.Main component="div">
        <div className={mobileNav}>{props.narrowNav}</div>
        {props.children}
      </AppShell.Main>
    </AppShell>
  );
}

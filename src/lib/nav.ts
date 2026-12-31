/** A collapsible taxonomy section in the site navigation. */
export type NavSectionKind = 'tags' | 'topics';

/** A top-level site navigation link. */
export interface NavItem {
  readonly href: string;
  readonly label: string;
}

/** A top-level site navigation item with both a root page link and an expandable list. */
export interface NavSection extends NavItem {
  readonly kind: NavSectionKind;
}

/** The standalone top-level navigation links, shared by the sidebar and the narrow-window row. */
export const navItems: readonly NavItem[] = [
  { href: '/timeline/', label: 'timeline' },
  { href: '/posts/', label: 'blog' },
  { href: '/pages/', label: 'pages' },
  { href: '/graph/', label: 'graph' },
];

/** The split top-level navigation items whose main button visits the index and whose toggle expands its list. */
export const navSections: readonly NavSection[] = [
  { href: '/topics/', kind: 'topics', label: 'topics' },
  { href: '/tags/', kind: 'tags', label: 'tags' },
];

/**
 * Whether a navigation item is the current section: its own path and everything beneath it.
 * @param pathname - The current path, which Next types as nullable in some environments.
 * @param href - The item's path, with leading and trailing slash.
 * @returns True when the item is the current section.
 */
export function isCurrent(pathname: string | null, href: string): boolean {
  if (pathname === null) {
    return false;
  }

  return pathname.startsWith(href);
}

import { parentOf, withAncestors } from './hierarchy';
import type { Doc, Topic } from './model';
import { navSections } from './nav';
import type { NavSectionKind } from './nav';
import { topicName } from './title-case';

/** One link in the sidebar: a topic or tag that a published article carries. */
export interface SidebarEntry {
  /* How many published articles are filed under it, including those under its nested topics. */
  readonly count: number;
  /* How deeply nested it is, so a nested topic can be indented under its parent. */
  readonly depth: number;
  readonly href: string;
  readonly label: string;
  /* The tag or topic's slug path, such as `ai/ml`, which its listing URL carries. */
  readonly path: string;
}

/**
 * Orders entries by how many articles they hold, then alphabetically by label, among siblings only: a nested entry follows its parent so the indentation still reads as a tree.
 * @param entries - Every entry, ancestors included.
 * @returns The entries in display order.
 */
function byCountThenName(entries: readonly SidebarEntry[]): readonly SidebarEntry[] {
  const present = new Set(entries.map((entry) => entry.path));
  const parentIn = (path: string): string | undefined => {
    const parent = parentOf(path);

    return parent !== undefined && present.has(parent) ? parent : undefined;
  };
  const childrenOf = (parent: string | undefined): SidebarEntry[] => entries.filter((entry) => parentIn(entry.path) === parent).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const walk = (parent: string | undefined): SidebarEntry[] => childrenOf(parent).flatMap((entry) => [entry, ...walk(entry.path)]);

  return walk(undefined);
}

/**
 * The sidebar's topic entries: every topic a published article carries, and every ancestor of one, most articles first and then alphabetically, each followed by its nested topics and named in title case.
 * @param topics - Each topic path mapped to the published documents under it.
 * @param defined - The topics that have a definition, whose title names them when they do.
 * @returns One entry per topic.
 */
export function topicEntries(topics: ReadonlyMap<string, readonly Doc[]>, defined: ReadonlyMap<string, Topic>): readonly SidebarEntry[] {
  return byCountThenName([...topics].map(([path, docs]) => ({ count: docs.length, depth: path.split('/').length - 1, href: `/topics/${path}/`, label: topicName(path, defined.get(path)?.title), path })));
}

/**
 * The sidebar's tag entries: every tag a published article carries, most articles first and then alphabetically, written as the tag is.
 * @param tags - Each tag path mapped to the published documents under it.
 * @returns One entry per tag.
 */
export function tagEntries(tags: ReadonlyMap<string, readonly Doc[]>): readonly SidebarEntry[] {
  return byCountThenName([...tags].map(([path, docs]) => ({ count: docs.length, depth: path.split('/').length - 1, href: `/tags/${path}/`, label: `#${path.split('/').at(-1) ?? path}`, path })));
}

/* A tag or topic listing's URL, which names its space and its slug path. */
const listingUrl = /^\/(?:tags|topics)\/(.+)\/$/;

/**
 * The sidebar sections that start open on a page: each section holding an entry for the page's own tag or topic or for any of its ancestors, so the page's entry and the entries it nests under are visible without the reader opening anything. A name is matched by its path in whichever section lists it, so the redirect page for a name from the other space opens the section the name really lives in.
 * @param pathname - The current path, or `null` where Next has none.
 * @param entries - Each section's entries.
 * @returns The kinds of the sections to open, in navigation order; empty on any page that is not a tag or topic listing a section holds.
 */
export function openSections(pathname: string | null, entries: Readonly<Record<NavSectionKind, readonly SidebarEntry[]>>): readonly NavSectionKind[] {
  const path = pathname === null ? undefined : listingUrl.exec(pathname)?.[1];
  if (path === undefined) {
    return [];
  }
  const lineage = new Set(withAncestors(path));

  return navSections.filter((section) => entries[section.kind].some((entry) => lineage.has(entry.path))).map((section) => section.kind);
}

/* Every sidebar view-transition name starts with this prefix, so no name begins with a digit, equals a CSS keyword or meets a name the rest of the page uses. */
const transitionPrefix = 'sidebar-';

/* The characters a name keeps as they are; every other UTF-8 byte, `_` included, becomes `_` and two hex digits, which keeps the mapping one-to-one. */
const keptAsIs = /^[a-z0-9-]$/;

/* A byte written in hexadecimal is two digits wide, which is what makes each escape a fixed width. */
const hex = 16;
const byteWidth = 2;

/**
 * The view-transition name of a sidebar collection or of its contents, which a page must give to one element only. Different ids always give different names, since only `_` starts an escape and each escape is a fixed width.
 * @param id - The collection's stable id, such as a section kind or a slug path, in any characters.
 * @returns A valid CSS custom ident, the same for the same id on every page.
 */
export function viewTransitionName(id: string): string {
  const escaped = [...new TextEncoder().encode(id)].map((byte) => {
    const char = String.fromCharCode(byte);

    return keptAsIs.test(char) ? char : `_${byte.toString(hex).padStart(byteWidth, '0')}`;
  });

  return transitionPrefix + escaped.join('');
}

/** The view-transition class every sidebar collection carries, which the cross-page animation styles. */
export const collectionTransitionClass = 'sidebar-collection';

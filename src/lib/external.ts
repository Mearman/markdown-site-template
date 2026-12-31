import { z } from 'zod';

/**
 * The real page title of every external URL the site links to, keyed by normalised URL. A title is data: fetched from the page where it can be, written by hand where the site refuses a fetch.
 */
export const externalTitlesSchema = z.record(z.string(), z.string().min(1));

const archivePrefix = /^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\//u;

/**
 * The page an archive snapshot is a copy of, so a link to a snapshot and a link to the page are one external node.
 * @param url - An external URL.
 * @returns The original URL for a Wayback Machine snapshot, else the URL unchanged.
 */
export function unwrapArchive(url: string): string {
  const original = url.replace(archivePrefix, '');
  if (original === url) {
    return url;
  }

  return /^https?:\/\//u.test(original) ? original : `https://${original}`;
}

/**
 * One graph item whose URL places it in the URL hierarchy.
 */
export interface UrlItem {
  readonly id: string;
  readonly url: string;
}

/**
 * A nested group of items sharing a host or path prefix.
 */
export interface UrlSubgraph {
  readonly id: string;
  readonly label: string;
  /* The URL prefix this subgraph stands for. */
  readonly url: string;
  /* A node whose URL matches this subgraph's prefix and is drawn merged into the container box. */
  readonly node?: string;
  /* The nearest enclosing subgraph id, absent for a top-level subgraph. */
  readonly parent?: string;
  /* Direct child node ids belonging immediately to this subgraph. */
  readonly nodes: readonly string[];
  /* Direct child subgraph ids belonging immediately to this subgraph. */
  readonly subgraphs: readonly string[];
}

interface Trie {
  readonly children: Map<string, Trie>;
  readonly items: string[];
}

interface CollapsedSubgraph {
  readonly kind: 'subgraph';
  readonly segments: readonly string[];
  readonly path: readonly string[];
  readonly nodes: readonly string[];
  readonly children: readonly CollapsedSubgraph[];
}

type CollapsedEntry = CollapsedSubgraph | { readonly kind: 'node'; readonly id: string };

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function segmentsOf(url: string): { readonly origin: string; readonly segments: readonly string[] } {
  const parsed = new URL(url);
  const host = parsed.host.replace(/^www\./u, '');
  const path = parsed.pathname.split('/').filter((part) => part !== '');
  const last = path.length - 1;
  if (parsed.search !== '' && last >= 0) {
    path[last] = `${path[last] ?? ''}${parsed.search}`;
  } else if (parsed.search !== '') {
    path.push(parsed.search);
  }

  return { origin: `${parsed.protocol}//${parsed.host}`, segments: [host, ...path] };
}

/**
 * The label of an external page with no fetched title (not fetched yet, a PDF, or a site that refuses automated requests): its last path segment without the file extension and with hyphens and underscores as spaces, followed by the host, or the host alone when the path is empty.
 * @param url - An absolute external URL.
 * @returns The label.
 */
export function urlLabel(url: string): string {
  const { hostname, pathname } = new URL(url);
  const segment = decodeURIComponent(pathname.split('/').findLast((part) => part !== '') ?? '')
    .replace(/\.[a-z0-9]{1,5}$/iu, '')
    .replaceAll(/[-_]+/gu, ' ')
    .trim();

  return segment === '' ? hostname : `${segment} (${hostname})`;
}

/**
 * Strips leading path segments and a trailing branch or tag reference (` at <ref>`) that enclosing subgraph labels already name.
 * @param label - The node label before shortening.
 * @param ancestorLabels - Enclosing subgraph labels ordered from outermost to innermost.
 * @returns The shortened label, or `label` unchanged when nothing can be stripped safely.
 */
export function stripSubgraphPrefix(label: string, ancestorLabels: readonly string[]): string {
  const ancestorSegments = ancestorLabels.flatMap((part) => part.split('/')).filter((part) => part !== '');
  let trimmed = label;
  let cursor = 0;
  for (;;) {
    const slash = trimmed.indexOf('/');
    if (slash <= 0 || slash === trimmed.length - 1) {
      break;
    }
    const head = trimmed.slice(0, slash);
    const match = ancestorSegments.indexOf(head, cursor);
    if (match === -1) {
      break;
    }
    trimmed = trimmed.slice(slash + 1);
    cursor = match + 1;
  }
  const refMark = ' at ';
  const at = trimmed.lastIndexOf(refMark);
  if (at > 0) {
    const ref = trimmed.slice(at + refMark.length);
    if (ancestorSegments.includes(ref)) {
      trimmed = trimmed.slice(0, at);
    }
  }

  return trimmed === '' ? label : trimmed;
}

function collapseTrie(trie: Trie, path: readonly string[], segment: string): CollapsedEntry {
  const childEntries = [...trie.children.entries()]
    .sort(([a], [b]) => byCodeUnit(a, b))
    .map(([childSegment, child]) => collapseTrie(child, [...path, childSegment], childSegment));
  if (trie.items.length === 1 && childEntries.length === 0) {
    const onlyNode = trie.items[0];
    if (onlyNode === undefined) {
      throw new Error(`leaf node at ${path.join('/')} is missing`);
    }

    return { id: onlyNode, kind: 'node' };
  }
  if (trie.items.length === 0 && childEntries.length === 1) {
    const only = childEntries[0];
    if (only === undefined) {
      throw new Error(`empty group at ${path.join('/')}`);
    }
    if (only.kind === 'node') {
      return only;
    }

    return { children: [only], kind: 'subgraph', nodes: [], path, segments: [segment] };
  }
  /* A link to the prefix is a node just like its siblings. Only the container grows with its children. */
  const nodes = [...trie.items, ...childEntries.flatMap((entry) => (entry.kind === 'node' ? [entry.id] : []))].sort(byCodeUnit);
  const children = childEntries.flatMap((entry) => (entry.kind === 'subgraph' ? [entry] : []));

  return { children, kind: 'subgraph', nodes, path, segments: [segment] };
}

/**
 * Groups items by URL host and path prefix into nested subgraphs: a lone node stays unwrapped in its enclosing group, a group wrapping only another group stays as its own single-child level, and a linked prefix has its own node inside the group. Every subgraph has a child group or at least two direct child nodes and appears before its descendants.
 * @param items - Items with stable node ids and absolute URLs.
 * @returns Subgraphs in pre-order (parents before children), deterministic for any input order.
 */
export function buildUrlSubgraphs(items: readonly UrlItem[]): readonly UrlSubgraph[] {
  const root: Trie = { children: new Map(), items: [] };
  const origins = new Map<string, string>();
  const sorted = [...items].sort((a, b) => byCodeUnit(a.url, b.url) || byCodeUnit(a.id, b.id));
  for (const item of sorted) {
    const { origin, segments } = segmentsOf(item.url);
    const host = segments[0] ?? origin;
    const knownOrigin = origins.get(host);
    if (knownOrigin === undefined || (new URL(knownOrigin).host.startsWith('www.') && !new URL(origin).host.startsWith('www.'))) {
      origins.set(host, origin);
    }
    let at = root;
    for (const segment of segments) {
      const next = at.children.get(segment) ?? { children: new Map<string, Trie>(), items: [] };
      at.children.set(segment, next);
      at = next;
    }
    at.items.push(item.id);
  }

  const out: UrlSubgraph[] = [];
  const urlFor = (path: readonly string[]): string => {
    const host = path[0] ?? '';

    return `${origins.get(host) ?? ''}/${path.slice(1).join('/')}`.replace(/\/$/u, '');
  };
  const emit = (group: CollapsedSubgraph, parent: string | undefined): string => {
    const url = urlFor(group.path);
    const id = `subgraph:${url}`;
    const childIds = group.children.map((child) => `subgraph:${urlFor(child.path)}`);
    out.push({
      id,
      label: group.segments.join('/'),
      nodes: group.nodes,
      ...(parent === undefined ? {} : { parent }),
      subgraphs: childIds,
      url,
    });
    for (const child of group.children) {
      emit(child, id);
    }

    return id;
  };

  for (const [host, child] of [...root.children.entries()].sort(([a], [b]) => byCodeUnit(a, b))) {
    const collapsed = collapseTrie(child, [host], host);
    if (collapsed.kind === 'subgraph') {
      emit(collapsed, undefined);
    }
  }

  return out;
}

const entities: Readonly<Record<string, string>> = { '&amp;': '&', '&apos;': "'", '&gt;': '>', '&lt;': '<', '&quot;': '"', '&#39;': "'", '&#8211;': '-', '&#8212;': '-' };

function decode(text: string): string {
  return text.replace(/&#?\w+;/gu, (entity) => entities[entity] ?? entity).replace(/\s+/gu, ' ').trim();
}

function meta(html: string, property: string): string | undefined {
  const tag = new RegExp(`<meta[^>]+(?:property|name)=["']${property}["'][^>]*>`, 'iu').exec(html)?.[0];

  return tag === undefined ? undefined : /content=["']([^"']*)["']/iu.exec(tag)?.[1];
}

/**
 * The title of a web page: its Open Graph title, else its `<title>`, with a trailing site name (a separator then the page's `og:site_name`) removed.
 * @param html - The page's HTML.
 * @returns The title, or `undefined` when the page names none.
 */
export function titleFromHtml(html: string): string | undefined {
  const raw = meta(html, 'og:title') ?? /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(html)?.[1];
  if (raw === undefined) {
    return undefined;
  }
  const title = decode(raw);
  const site = meta(html, 'og:site_name');
  const escaped = site === undefined ? undefined : decode(site).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const bare = escaped === undefined ? title : title.replace(new RegExp(`\\s*[|\\-\u2013\u2014\u00b7:]\\s*${escaped}$`, 'iu'), '');

  return bare === '' ? undefined : bare;
}

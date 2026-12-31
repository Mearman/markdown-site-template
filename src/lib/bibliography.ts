import { toString as nodeText } from 'mdast-util-to-string';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { FootnoteDefinition, Link, Root } from 'mdast';

import { datesCompatible, datePartsOf, formatDateParts, formatFootnoteMarkdown, moreSpecificDate } from './citations';
import type { DateParts, Reference, ReferenceAuthor } from './citations';
import { unwrapArchive } from './external';
import { isPublished } from './model';
import type { Model } from './model';
import type { Problem } from './problems';
import type { Publication } from './schema';
import { canonicalWayback, isWaybackReplay } from './wayback';

const archiveHost = /web\.archive\.org|archive\.org\/wayback|archive\.ph/iu;
const bareFootnoteMarker = /\[\^([A-Za-z0-9_-]+)\](?!:)/gu;
const referenceLinkPattern = /\[([^\]\n]+)\]\[([A-Za-z][A-Za-z0-9_-]*)\]/gu;
const onlineMarkerPattern = /\[Online\]\.\s*Available:\s*(?:<([^>\s]+)>|(https?:\/\/[^\s)>\]]+))/iu;
const localFootnoteDefLine = /^\[\^([^\]]+)\]:/gmu;
const localLinkDefLine = /^\[([^\]]+)\]:\s+\S/gmu;
const monthIndexOffset = 1;
const githubHost = 'github.com';
const rawGithubHost = 'raw.githubusercontent.com';
const refSegmentIndex = 3;
const rawPathStartIndex = 4;
const minRawSegments = 5;
const minQuoteTitleLength = 2;
const minYear = 1500;
const maxYear = 2100;
const minDay = 1;
const maxDay = 31;

const monthLookup: Readonly<Record<string, number>> = {
  apr: 4,
  april: 4,
  aug: 8,
  august: 8,
  dec: 12,
  december: 12,
  feb: 2,
  february: 2,
  jan: 1,
  january: 1,
  jul: 7,
  july: 7,
  jun: 6,
  june: 6,
  mar: 3,
  march: 3,
  may: 5,
  nov: 11,
  november: 11,
  oct: 10,
  october: 10,
  sep: 9,
  sept: 9,
  september: 9,
};

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * Normalises an external URL for bibliography deduplication and conflict detection: unwraps Wayback snapshots, upgrades `http:` to `https:`, removes fragments and trailing slashes, equates `raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>` with `github.com/<owner>/<repo>/blob/<ref>/<path>`, and lowercases GitHub `owner/repo` segments.
 * @param url - An absolute HTTP(S) URL or Wayback snapshot URL.
 * @returns The canonical bibliography lookup key.
 */
export function bibliographyUrlKey(url: string): string {
  const unwrapped = unwrapArchive(url);
  const parsed = new URL(unwrapped);
  parsed.hash = '';
  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
  }
  const host = parsed.hostname.toLowerCase();
  if (host === rawGithubHost) {
    const parts = parsed.pathname.split('/');
    const owner = parts[1];
    const repo = parts[2];
    const ref = parts[refSegmentIndex];
    if (parts.length >= minRawSegments && owner !== undefined && owner !== '' && repo !== undefined && repo !== '' && ref !== undefined && ref !== '') {
      parsed.hostname = githubHost;
      parsed.pathname = ['', owner.toLowerCase(), repo.toLowerCase(), 'blob', ref, ...parts.slice(rawPathStartIndex)].join('/');
    }
  } else if (host === githubHost) {
    const parts = parsed.pathname.split('/');
    const owner = parts[1];
    const repo = parts[2];
    if (owner !== undefined && owner !== '') {
      parts[1] = owner.toLowerCase();
    }
    if (repo !== undefined && repo !== '') {
      parts[2] = repo.toLowerCase();
    }
    parsed.pathname = parts.join('/');
  }
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }
  const text = parsed.toString();

  return parsed.pathname === '/' && parsed.search === '' ? text.slice(0, -1) : text;
}

/**
 * Extracts a citation-relevant URL normalisation compatible with `graph.ts` node IDs.
 * @param url - An absolute HTTP(S) URL.
 * @returns Normalised URL preserving scheme and path case.
 */
function normaliseExternalUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }
  const text = parsed.toString();

  return parsed.pathname === '/' && parsed.search === '' ? text.slice(0, -1) : text;
}

/**
 * Parsed metadata extracted from a local GFM footnote definition.
 */
export interface ParsedFootnote {
  readonly archive?: string;
  readonly id: string;
  readonly issued?: DateParts;
  readonly line: number;
  readonly primaryUrl?: string;
  readonly title?: string;
}

/**
 * A merged, deduplicated bibliography record combining `data/references.json` and/or local footnote definitions.
 */
export interface ResolvedReference {
  readonly DOI?: string;
  readonly URL?: string;
  readonly aliasIds: readonly string[];
  readonly archive?: string;
  readonly author?: readonly ReferenceAuthor[];
  readonly 'container-title'?: string;
  readonly id: string;
  readonly issue?: number | string;
  readonly issued?: DateParts;
  readonly note?: string;
  readonly page?: string;
  readonly publicSource: boolean;
  readonly publisher?: string;
  readonly sources: readonly string[];
  readonly title?: string;
  readonly 'title-short'?: string;
  readonly type?: string;
  readonly urlKey?: string;
  readonly volume?: number | string;
}

/**
 * Build-time bibliography with both full (drafts included) and public-only views, plus any conflicts discovered.
 */
export interface Bibliography {
  readonly byId: ReadonlyMap<string, ResolvedReference>;
  readonly byUrl: ReadonlyMap<string, ResolvedReference>;
  readonly entries: readonly ResolvedReference[];
  readonly problems: readonly Problem[];
  readonly publicById: ReadonlyMap<string, ResolvedReference>;
  readonly publicByUrl: ReadonlyMap<string, ResolvedReference>;
}

/**
 * A footnote or reference-link citation found in a document body.
 */
export interface CitationUse {
  readonly id: string;
  readonly line?: number;
}

function isValidDay(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(day) || day < minDay || day > maxDay || year < minYear || year > maxYear) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - monthIndexOffset, day));

  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - monthIndexOffset && probe.getUTCDate() === day;
}

function parseMonth(raw: string): number | undefined {
  return monthLookup[raw.toLowerCase().replace(/\.$/u, '')];
}

const monthNames = 'Jan\\.?|January|Feb\\.?|February|Mar\\.?|March|Apr\\.?|April|May|Jun\\.?|June|Jul\\.?|July|Aug\\.?|August|Sep\\.?|Sept\\.?|September|Oct\\.?|October|Nov\\.?|November|Dec\\.?|December';
const mdyPattern = new RegExp(`\\b(${monthNames})\\s+(\\d{1,2}),?\\s+((?:1[5-9]|20)\\d{2})\\b`, 'iu');
const dmyPattern = new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\s+((?:1[5-9]|20)\\d{2})\\b`, 'iu');
const myPattern = new RegExp(`\\b(${monthNames})\\s+((?:1[5-9]|20)\\d{2})\\b`, 'iu');
const yearOnlyPattern = /\b((?:1[5-9]|20)\d{2})\b/u;

const dateToken = `(?:(?:${monthNames})\\s+\\d{1,2},?\\s+(?:1[5-9]|20)\\d{2}|\\d{1,2}\\s+(?:${monthNames})\\s+(?:1[5-9]|20)\\d{2}|(?:${monthNames})\\s+(?:1[5-9]|20)\\d{2}|(?:1[5-9]|20)\\d{2})`;
const nonPublicationClauses = new RegExp(`\\b(?:accessed|as archived|still open on|open on|merged|pinned(?:\\s+update)?)\\s+${dateToken}`, 'giu');
const quoteSkipContext = /\b(?:sec\.?|secs\.?|section|entries for|definition of|quoting)\s*$/iu;

function stripTextForDate(raw: string, titleRanges: readonly string[]): string {
  let cleaned = raw;
  const marker = /\[Online\]\.\s*Available:/iu.exec(cleaned);
  if (marker !== null) {
    cleaned = cleaned.slice(0, marker.index);
  }
  for (const snippet of titleRanges) {
    if (snippet.length >= minQuoteTitleLength) {
      cleaned = cleaned.replace(snippet, ' ');
    }
  }

  return cleaned
    .replaceAll(/"[^"]*"/gu, ' ')
    .replaceAll(/\u201C[^\u201D]*\u201D/gu, ' ')
    .replaceAll(/https?:\/\/[^\s)>\]]+/giu, ' ')
    .replaceAll(/\bdoi:\s*\S+/giu, ' ')
    .replaceAll(/\barXiv[:\s]+\d{4}\.\d+(?:v\d+)?/giu, ' ')
    .replaceAll(/\bcommit\s+[0-9a-f]{7,40}\b/giu, ' ')
    .replaceAll(/\b(?:1[5-9]|20)\d{2}[01]\d[0-3]\d\b/gu, ' ')
    .replaceAll(nonPublicationClauses, ' ');
}

function extractIssuedDate(text: string, titleRanges: readonly string[]): DateParts | undefined {
  const cleaned = stripTextForDate(text, titleRanges);
  const mdy = mdyPattern.exec(cleaned);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const month = parseMonth(mdy[1]);
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month !== undefined && isValidDay(year, month, day)) {
      return [year, month, day];
    }
  }
  const dmy = dmyPattern.exec(cleaned);
  if (dmy?.[1] !== undefined && dmy[2] !== undefined && dmy[3] !== undefined) {
    const day = Number(dmy[1]);
    const month = parseMonth(dmy[2]);
    const year = Number(dmy[3]);
    if (month !== undefined && isValidDay(year, month, day)) {
      return [year, month, day];
    }
  }
  const my = myPattern.exec(cleaned);
  if (my?.[1] !== undefined && my[2] !== undefined) {
    const month = parseMonth(my[1]);
    const year = Number(my[2]);
    if (month !== undefined) {
      return [year, month];
    }
  }
  const yearOnly = yearOnlyPattern.exec(cleaned);
  if (yearOnly?.[1] !== undefined) {
    return [Number(yearOnly[1])];
  }

  return undefined;
}

function cleanTitle(raw: string): string {
  return raw.trim().replace(/^[""\u201C]+|[""\u201D]+$/gu, '').replace(/[,;:\s]+$/u, '').trim();
}

function extractTitle(node: FootnoteDefinition, beforeOnline: string): { readonly emphasisTexts: readonly string[]; readonly title: string | undefined } {
  const emphasisTexts: string[] = [];
  visit(node, 'emphasis', (emphasis) => {
    emphasisTexts.push(nodeText(emphasis));
  });
  for (const match of beforeOnline.matchAll(/"([^"]+)"/gu)) {
    const candidate = match[1];
    if (candidate === undefined || candidate.trim().length < minQuoteTitleLength) {
      continue;
    }
    const prefix = beforeOnline.slice(0, match.index);
    if (quoteSkipContext.test(prefix)) {
      continue;
    }

    return { emphasisTexts, title: cleanTitle(candidate) };
  }
  const firstEmphasis = emphasisTexts[0];
  if (firstEmphasis !== undefined && cleanTitle(firstEmphasis).length >= minQuoteTitleLength && beforeOnline.includes(firstEmphasis)) {
    return { emphasisTexts, title: cleanTitle(firstEmphasis) };
  }
  let firstLinkText: string | undefined;
  visit(node, 'link', (link: Link) => {
    if (firstLinkText === undefined) {
      const value = cleanTitle(nodeText(link));
      if (value !== '' && !/^https?:\/\//iu.test(value) && value.toLowerCase() !== 'snapshot') {
        firstLinkText = value;
      }
    }
  });

  return { emphasisTexts, title: firstLinkText };
}

/**
 * Parses a local GFM footnote definition node into structured citation fields without failing on free-form prose notes.
 * @param node - The mdast `footnoteDefinition` node.
 * @returns The extracted footnote fields.
 */
export function parseFootnoteDefinition(node: FootnoteDefinition): ParsedFootnote {
  const text = nodeText(node);
  const marker = /\[Online\]\.\s*Available:/iu.exec(text);
  const beforeOnline = marker === null ? text : text.slice(0, marker.index);
  const linkUrls: string[] = [];
  visit(node, 'link', (link: Link) => {
    if (/^https?:\/\//iu.test(link.url)) {
      linkUrls.push(link.url);
    }
  });
  const onlineMatch = onlineMarkerPattern.exec(text);
  const onlineUrl = onlineMatch?.[1] ?? onlineMatch?.[2]?.replace(/[.,;:]+$/u, '');
  const nonArchiveLinks = linkUrls.filter((url) => !archiveHost.test(url));
  const archiveLinks = linkUrls.filter((url) => archiveHost.test(url));
  const firstArchive = archiveLinks[0];
  const primaryUrl = onlineUrl !== undefined && !archiveHost.test(onlineUrl)
    ? onlineUrl
    : nonArchiveLinks[0] ?? (firstArchive === undefined ? undefined : unwrapArchive(firstArchive));
  const primaryKey = primaryUrl === undefined ? undefined : bibliographyUrlKey(primaryUrl);
  const matchingArchive = primaryKey === undefined
    ? undefined
    : archiveLinks.find((url) => bibliographyUrlKey(unwrapArchive(url)) === primaryKey);
  const { emphasisTexts, title } = extractTitle(node, beforeOnline);
  const issued = extractIssuedDate(text, emphasisTexts);

  return {
    ...(matchingArchive === undefined ? {} : { archive: matchingArchive }),
    id: node.identifier,
    ...(issued === undefined ? {} : { issued }),
    line: node.position?.start.line ?? 1,
    ...(primaryUrl === undefined ? {} : { primaryUrl }),
    ...(title === undefined ? {} : { title }),
  };
}

/**
 * Normalises a title for conflict comparison: case-insensitive, straight quotes, ASCII dashes and collapsed whitespace.
 * @param title - A source title.
 * @returns The normalised comparison key.
 */
export function normaliseTitle(title: string): string {
  return cleanTitle(title)
    .toLowerCase()
    .replaceAll(/[\u2018\u2019]/gu, "'")
    .replaceAll(/[\u201C\u201D]/gu, '"')
    .replaceAll(/[\u2013\u2014]/gu, '-')
    .replace(/[.]+$/u, '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

/**
 * Compares two citation titles for equivalence across minor typographic variations.
 * @param a - First title.
 * @param b - Second title.
 * @returns True when the normalised titles match.
 */
export function titlesCompatible(a: string, b: string): boolean {
  return normaliseTitle(a) === normaliseTitle(b);
}

interface MutableEntry {
  DOI?: string;
  URL?: string;
  readonly aliasIds: Set<string>;
  archive?: string;
  author?: readonly ReferenceAuthor[];
  'container-title'?: string;
  id: string;
  issue?: number | string;
  issued?: DateParts;
  note?: string;
  page?: string;
  publicSource: boolean;
  publisher?: string;
  readonly sources: string[];
  title?: string;
  'title-short'?: string;
  type?: string;
  urlKey?: string;
  volume?: number | string;
}

interface Registry {
  readonly byId: Map<string, MutableEntry>;
  readonly byUrl: Map<string, MutableEntry>;
  readonly entries: MutableEntry[];
}

function createRegistry(): Registry {
  return { byId: new Map(), byUrl: new Map(), entries: [] };
}

function freezeRegistry(registry: Registry): { readonly byId: ReadonlyMap<string, ResolvedReference>; readonly byUrl: ReadonlyMap<string, ResolvedReference>; readonly entries: readonly ResolvedReference[] } {
  const frozenByEntry = new Map<MutableEntry, ResolvedReference>();
  const entries = registry.entries.map((item) => {
    const frozen: ResolvedReference = {
      ...(item.DOI === undefined ? {} : { DOI: item.DOI }),
      ...(item.URL === undefined ? {} : { URL: item.URL }),
      aliasIds: [...item.aliasIds].sort(),
      ...(item.archive === undefined ? {} : { archive: item.archive }),
      ...(item.author === undefined ? {} : { author: item.author }),
      ...(item['container-title'] === undefined ? {} : { 'container-title': item['container-title'] }),
      id: item.id,
      ...(item.issue === undefined ? {} : { issue: item.issue }),
      ...(item.issued === undefined ? {} : { issued: item.issued }),
      ...(item.note === undefined ? {} : { note: item.note }),
      ...(item.page === undefined ? {} : { page: item.page }),
      publicSource: item.publicSource,
      ...(item.publisher === undefined ? {} : { publisher: item.publisher }),
      sources: [...item.sources],
      ...(item.title === undefined ? {} : { title: item.title }),
      ...(item['title-short'] === undefined ? {} : { 'title-short': item['title-short'] }),
      ...(item.type === undefined ? {} : { type: item.type }),
      ...(item.urlKey === undefined ? {} : { urlKey: item.urlKey }),
      ...(item.volume === undefined ? {} : { volume: item.volume }),
    };
    frozenByEntry.set(item, frozen);

    return frozen;
  });
  const byId = new Map<string, ResolvedReference>();
  for (const [id, item] of registry.byId) {
    const frozen = frozenByEntry.get(item);
    if (frozen !== undefined) {
      byId.set(id, frozen);
    }
  }
  const byUrl = new Map<string, ResolvedReference>();
  for (const [key, item] of registry.byUrl) {
    const frozen = frozenByEntry.get(item);
    if (frozen !== undefined) {
      byUrl.set(key, frozen);
    }
  }

  return { byId, byUrl, entries };
}

function conflictProblem(file: string, line: number | undefined, message: string): Problem {
  return { file, kind: 'bibliography-conflict', ...(line === undefined ? {} : { line }), message };
}

interface MergeOptions {
  readonly file: string;
  readonly footnote: ParsedFootnote;
  readonly publicSource: boolean;
  readonly reportProblems: boolean;
}

function mergeFootnoteInto(registry: Registry, options: MergeOptions): readonly Problem[] {
  const { file, footnote, publicSource, reportProblems } = options;
  const problems: Problem[] = [];
  const urlKey = footnote.primaryUrl === undefined ? undefined : bibliographyUrlKey(footnote.primaryUrl);
  const byIdMatch = registry.byId.get(footnote.id);
  const byUrlMatch = urlKey === undefined ? undefined : registry.byUrl.get(urlKey);
  if (byIdMatch !== undefined && byUrlMatch !== undefined && byIdMatch !== byUrlMatch) {
    if (reportProblems) {
      problems.push(conflictProblem(file, footnote.line, `footnote [^${footnote.id}] links to ${String(footnote.primaryUrl)} (already known as "${byUrlMatch.id}"), conflicting with existing "${byIdMatch.id}" (${String(byIdMatch.URL)})`));
    }

    return problems;
  }
  const target = byIdMatch ?? byUrlMatch;
  if (target === undefined) {
    const created: MutableEntry = {
      aliasIds: new Set(),
      ...(footnote.archive === undefined ? {} : { archive: footnote.archive }),
      id: footnote.id,
      ...(footnote.issued === undefined ? {} : { issued: footnote.issued }),
      publicSource,
      sources: [file],
      ...(footnote.title === undefined ? {} : { title: footnote.title }),
      ...(footnote.primaryUrl === undefined ? {} : { URL: normaliseExternalUrl(footnote.primaryUrl) }),
      ...(urlKey === undefined ? {} : { urlKey }),
    };
    registry.entries.push(created);
    registry.byId.set(footnote.id, created);
    if (urlKey !== undefined) {
      registry.byUrl.set(urlKey, created);
    }

    return problems;
  }
  if (byIdMatch !== undefined && urlKey !== undefined && target.urlKey !== undefined && target.urlKey !== urlKey) {
    if (reportProblems) {
      problems.push(conflictProblem(file, footnote.line, `footnote [^${footnote.id}] points to ${String(footnote.primaryUrl)}, which conflicts with ${String(target.URL)} declared in ${target.sources.join(', ')}`));
    }

    return problems;
  }
  if (footnote.issued !== undefined) {
    if (target.issued !== undefined && !datesCompatible(target.issued, footnote.issued)) {
      if (reportProblems) {
        problems.push(conflictProblem(file, footnote.line, `footnote [^${footnote.id}] has date ${formatDateParts(footnote.issued)}, conflicting with ${formatDateParts(target.issued)} declared in ${target.sources.join(', ')}`));
      }
    } else {
      const mergedDate = moreSpecificDate(target.issued, footnote.issued);
      if (mergedDate !== undefined) {
        target.issued = mergedDate;
      }
    }
  }
  if (footnote.title !== undefined) {
    if (target.title !== undefined && !titlesCompatible(target.title, footnote.title)) {
      if (reportProblems) {
        problems.push(conflictProblem(file, footnote.line, `footnote [^${footnote.id}] has title "${footnote.title}", conflicting with "${target.title}" declared in ${target.sources.join(', ')}`));
      }
    } else {
      target.title ??= footnote.title;
    }
  }
  if (footnote.archive !== undefined) {
    if (target.archive !== undefined && target.archive !== footnote.archive) {
      if (reportProblems) {
        problems.push(conflictProblem(file, footnote.line, `footnote [^${footnote.id}] has archive ${footnote.archive}, conflicting with ${target.archive} declared in ${target.sources.join(', ')}`));
      }
    } else {
      target.archive ??= footnote.archive;
    }
  }
  if (target.URL === undefined && footnote.primaryUrl !== undefined && urlKey !== undefined) {
    target.URL = normaliseExternalUrl(footnote.primaryUrl);
    target.urlKey = urlKey;
    registry.byUrl.set(urlKey, target);
  }
  if (publicSource) {
    target.publicSource = true;
  }
  if (!target.sources.includes(file)) {
    target.sources.push(file);
  }
  if (footnote.id !== target.id) {
    target.aliasIds.add(footnote.id);
    if (!registry.byId.has(footnote.id)) {
      registry.byId.set(footnote.id, target);
    }
  }

  return problems;
}

function ingestJsonReference(registry: Registry, entry: Reference, reportProblems: boolean): readonly Problem[] {
  const problems: Problem[] = [];
  const file = 'data/references.json';
  if (registry.byId.has(entry.id)) {
    if (reportProblems) {
      problems.push({ file, kind: 'bibliography-duplicate-id', message: `reference id "${entry.id}" is defined more than once` });
    }

    return problems;
  }
  const urlKey = entry.URL === undefined ? undefined : bibliographyUrlKey(entry.URL);
  if (urlKey !== undefined && registry.byUrl.has(urlKey)) {
    const existing = registry.byUrl.get(urlKey);
    if (reportProblems) {
      problems.push({ file, kind: 'bibliography-duplicate-url', message: `URL ${String(entry.URL)} in "${entry.id}" duplicates "${String(existing?.id)}"` });
    }

    return problems;
  }
  if (entry.archive !== undefined && isWaybackReplay(entry.archive)) {
    const canonical = canonicalWayback(entry.archive);
    if (canonical === undefined || entry.archive !== canonical) {
      if (reportProblems) {
        problems.push({ file, kind: 'wayback-format', message: canonical ?? `Expected a 14-digit timestamp and original URL in ${entry.archive}` });
      }
    } else if (urlKey !== undefined && bibliographyUrlKey(unwrapArchive(entry.archive)) !== urlKey) {
      if (reportProblems) {
        problems.push(conflictProblem(file, undefined, `archive snapshot for "${entry.id}" points at ${unwrapArchive(entry.archive)}, not ${String(entry.URL)}`));
      }
    }
  }
  const issued = datePartsOf(entry);
  const created: MutableEntry = {
    ...(entry.DOI === undefined ? {} : { DOI: entry.DOI }),
    ...(entry.URL === undefined ? {} : { URL: normaliseExternalUrl(entry.URL) }),
    aliasIds: new Set(),
    ...(entry.archive === undefined ? {} : { archive: entry.archive }),
    ...(entry.author === undefined ? {} : { author: entry.author }),
    ...(entry['container-title'] === undefined ? {} : { 'container-title': entry['container-title'] }),
    id: entry.id,
    ...(entry.issue === undefined ? {} : { issue: entry.issue }),
    ...(issued === undefined ? {} : { issued }),
    ...(entry.note === undefined ? {} : { note: entry.note }),
    ...(entry.page === undefined ? {} : { page: entry.page }),
    publicSource: true,
    ...(entry.publisher === undefined ? {} : { publisher: entry.publisher }),
    sources: [file],
    ...(entry.title === undefined ? {} : { title: entry.title }),
    ...(entry['title-short'] === undefined ? {} : { 'title-short': entry['title-short'] }),
    type: entry.type,
    ...(urlKey === undefined ? {} : { urlKey }),
    ...(entry.volume === undefined ? {} : { volume: entry.volume }),
  };
  registry.entries.push(created);
  registry.byId.set(entry.id, created);
  if (urlKey !== undefined) {
    registry.byUrl.set(urlKey, created);
  }

  return problems;
}

/**
 * Builds the unified bibliography from `data/references.json` and every document's local footnote definitions, deduplicating by ID and normalised URL, cross-populating missing or coarser fields, keeping a public-only view free of draft metadata, and reporting every conflict.
 * @param jsonRefs - Parsed entries from `data/references.json`.
 * @param model - The content model containing all markdown documents.
 * @returns The full bibliography, public-only view, and all detected problems.
 */
export function buildBibliography(jsonRefs: readonly Reference[], model: Model): Bibliography {
  const problems: Problem[] = [];
  const full = createRegistry();
  const publicOnly = createRegistry();
  for (const entry of jsonRefs) {
    problems.push(...ingestJsonReference(full, entry, true));
    ingestJsonReference(publicOnly, entry, false);
  }
  const docs = [...model.docs].sort((a, b) => a.path.localeCompare(b.path));
  for (const doc of docs) {
    const tree = parser.parse(doc.body);
    const pub = isPublished(doc);
    visit(tree, 'footnoteDefinition', (node: FootnoteDefinition) => {
      const footnote = parseFootnoteDefinition(node);
      problems.push(...mergeFootnoteInto(full, { file: doc.path, footnote, publicSource: pub, reportProblems: true }));
      if (pub) {
        mergeFootnoteInto(publicOnly, { file: doc.path, footnote, publicSource: true, reportProblems: false });
      }
    });
  }
  const frozenFull = freezeRegistry(full);
  const frozenPublic = freezeRegistry(publicOnly);

  return {
    byId: frozenFull.byId,
    byUrl: frozenFull.byUrl,
    entries: frozenFull.entries,
    problems,
    publicById: frozenPublic.byId,
    publicByUrl: frozenPublic.byUrl,
  };
}

/**
 * Finds all footnote citation identifiers in a parsed markdown tree, including bare `[^id]` markers that have no local definition.
 * @param tree - Parsed mdast tree.
 * @returns Every citation use in document order.
 */
export function citedFootnoteIds(tree: Root): readonly CitationUse[] {
  const uses: CitationUse[] = [];
  visit(tree, (node) => {
    if (node.type === 'footnoteReference') {
      const line = node.position?.start.line;
      uses.push({ id: node.identifier, ...(line === undefined ? {} : { line }) });
    } else if (node.type === 'text') {
      const baseLine = node.position?.start.line;
      for (const match of node.value.matchAll(bareFootnoteMarker)) {
        const id = match[1];
        if (id !== undefined) {
          const offset = match.index;
          const newlinesBefore = node.value.slice(0, offset).split('\n').length - 1;
          const line = baseLine === undefined ? undefined : baseLine + newlinesBefore;
          uses.push({ id: id.toLowerCase(), ...(line === undefined ? {} : { line }) });
        }
      }
    }
  });

  return uses;
}

/**
 * Finds all `[text][id]` bibliography reference links in a parsed markdown tree whose `id` is not defined locally in the same file.
 * @param tree - Parsed mdast tree.
 * @param localLinkDefs - Lower-case identifiers defined locally via `[id]: url`.
 * @returns Every non-local reference-style link candidate in document order.
 */
export function citedReferenceLinks(tree: Root, localLinkDefs: ReadonlySet<string>): readonly CitationUse[] {
  const uses: CitationUse[] = [];
  visit(tree, (node) => {
    if (node.type === 'linkReference') {
      if (!localLinkDefs.has(node.identifier.toLowerCase())) {
        const line = node.position?.start.line;
        uses.push({ id: node.identifier, ...(line === undefined ? {} : { line }) });
      }
    } else if (node.type === 'text') {
      const baseLine = node.position?.start.line;
      for (const match of node.value.matchAll(referenceLinkPattern)) {
        const id = match[2];
        if (id !== undefined && !localLinkDefs.has(id.toLowerCase())) {
          const newlinesBefore = node.value.slice(0, match.index).split('\n').length - 1;
          const line = baseLine === undefined ? undefined : baseLine + newlinesBefore;
          uses.push({ id, ...(line === undefined ? {} : { line }) });
        }
      }
    }
  });

  return uses;
}

/**
 * Collects all local link definition identifiers (`[id]: url`) in a markdown tree.
 * @param tree - Parsed mdast tree.
 * @returns Lower-case identifiers defined in the file.
 */
export function localLinkDefinitionIds(tree: Root): ReadonlySet<string> {
  const defs = new Set<string>();
  visit(tree, 'definition', (node) => {
    defs.add(node.identifier.toLowerCase());
  });

  return defs;
}

/**
 * Expands a document body before rendering so bibliography-declared `[^id]` footnotes and `[text][id]` links render inline, and local footnotes missing an archive link receive any cross-populated archive snapshot.
 * @param body - Document markdown body.
 * @param bibliography - The merged bibliography.
 * @param published - Document publication state (published docs only read `publicById`).
 * @returns Markdown ready for `checkFootnotes` and HTML rendering.
 */
export function expandBibliographyMarkdown(body: string, bibliography: Bibliography, published: Publication): string {
  const lookup = published === false ? bibliography.byId : bibliography.publicById;
  const tree = parser.parse(body);
  const localFootnotes = new Set<string>();
  for (const match of body.matchAll(localFootnoteDefLine)) {
    const id = match[1];
    if (id !== undefined) {
      localFootnotes.add(id.toLowerCase());
    }
  }
  const localLinkDefs = new Set<string>(localLinkDefinitionIds(tree));
  for (const match of body.matchAll(localLinkDefLine)) {
    const id = match[1];
    if (id !== undefined && !id.startsWith('^')) {
      localLinkDefs.add(id.toLowerCase());
    }
  }
  let expanded = body.replaceAll(/^\[\^([^\]]+)\]:(.*)$/gmu, (line, rawId: string, rest: string) => {
    const entry = lookup.get(rawId.toLowerCase());
    if (entry?.archive === undefined || archiveHost.test(rest) || !/https?:\/\//iu.test(rest)) {
      return line;
    }
    const trimmed = rest.trimEnd();
    const separator = trimmed.endsWith('.') ? ' ' : '. ';

    return `[^${rawId}]:${trimmed}${separator}Archived: <${entry.archive}>`;
  });
  const appended: string[] = [];
  const addedFootnotes = new Set<string>();
  for (const use of citedFootnoteIds(tree)) {
    const key = use.id.toLowerCase();
    if (localFootnotes.has(key) || addedFootnotes.has(key)) {
      continue;
    }
    const entry = lookup.get(key);
    if (entry !== undefined) {
      addedFootnotes.add(key);
      appended.push(`[^${use.id}]: ${formatFootnoteMarkdown(entry)}`);
    }
  }
  const addedLinks = new Set<string>();
  for (const use of citedReferenceLinks(tree, localLinkDefs)) {
    const key = use.id.toLowerCase();
    if (addedLinks.has(key)) {
      continue;
    }
    const entry = lookup.get(use.id) ?? lookup.get(key);
    if (entry?.URL !== undefined) {
      addedLinks.add(key);
      appended.push(`[${use.id}]: <${entry.URL}>`);
    }
  }
  if (appended.length > 0) {
    expanded = `${expanded.trimEnd()}\n\n${appended.join('\n')}\n`;
  }

  return expanded;
}

/**
 * Returns every external URL referenced by `[^id]` or `[text][id]` citations in a document body, resolved from the appropriate bibliography view.
 * @param body - Document markdown body.
 * @param bibliography - Merged bibliography.
 * @param published - Document publication state (published docs only read `publicById`).
 * @returns Resolved citation URLs (may contain duplicates).
 */
export function documentCitationUrls(body: string, bibliography: Bibliography, published: Publication): readonly string[] {
  const lookup = published === false ? bibliography.byId : bibliography.publicById;
  const tree = parser.parse(body);
  const localLinkDefs = localLinkDefinitionIds(tree);
  const urls: string[] = [];
  for (const use of [...citedFootnoteIds(tree), ...citedReferenceLinks(tree, localLinkDefs)]) {
    const entry = lookup.get(use.id) ?? lookup.get(use.id.toLowerCase());
    if (entry?.URL !== undefined) {
      urls.push(entry.URL);
    }
  }

  return urls;
}

/**
 * Returns the graph label preferred by the public bibliography for an external URL (`title-short`, else `title`).
 * @param bibliography - Merged bibliography.
 * @param url - External URL to look up.
 * @returns The preferred title, or `undefined` when the public bibliography has no title for that URL.
 */
export function graphTitleForUrl(bibliography: Bibliography, url: string): string | undefined {
  const entry = bibliography.publicByUrl.get(bibliographyUrlKey(url));

  return entry?.['title-short'] ?? entry?.title;
}

/**
 * Strips unresolved bare footnote markers (`[^id]`) from prose text so prose checks treat them like remark-parsed footnote references.
 * @param text - Plain text run inside a markdown AST node.
 * @returns Text without bare footnote markers.
 */
export function stripBareFootnoteMarkers(text: string): string {
  return text.replaceAll(bareFootnoteMarker, '');
}

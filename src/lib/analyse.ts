import { posix } from 'node:path';

import GithubSlugger from 'github-slugger';
import { toString as nodeText } from 'mdast-util-to-string';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { Heading, Root } from 'mdast';

import { siteConfig } from '../site.config';
import { bibliographyUrlKey, buildBibliography, citedFootnoteIds, citedReferenceLinks, localLinkDefinitionIds } from './bibliography';
import type { Bibliography, ResolvedReference } from './bibliography';
import { compareSourceDate, earlierDateCutoff, earliestIsoDate, formatDateParts, latestIsoDate, parseIsoDate, parseUpdateHeadingDate } from './citations';
import type { DateParts, Reference as BibliographyInput } from './citations';
import { isPublished } from './model';
import type { Doc, Model } from './model';
import { isArchiveYearUrl } from './archive';
import { ancestorsOf, parentOf } from './hierarchy';
import { nearestSlug } from './nearest';
import { filenameDate, locate } from './paths';
import { captures } from './wayback';
import { unwrapArchive } from './external';
import { isPhotoLink } from './widgets/photo';
import type { Problem } from './problems';
import type { Publication } from './schema';
import { suggestEarlierTarget, suggestForLateCitation, suggestForUpdateOrder } from './temporal-fixes';
import type { Need, PostTimeline, UpdateSection } from './temporal-fixes';

export const siteOrigin: string = siteConfig.url;

/* Routes that exist without a content file, so a link to them is never broken. */
const generatedRoutes: readonly string[] = ['/', '/graph/', '/posts/', '/timeline/', '/topics/', '/pages/'];

export type EdgeKind = 'external' | 'link' | 'parent' | 'repo' | 'tag';

export interface Edge {
  readonly from: string;
  readonly kind: EdgeKind;
  readonly to: string;
}

export interface Ghost {
  readonly id: string;
  /* Repo-relative path the author linked. */
  readonly target: string;
  readonly referrers: readonly string[];
  readonly state: 'missing' | 'unpublished';
  /* The existing page of the same kind this target is a near miss of, so a typo can be told from a page that is simply not written yet. */
  readonly nearest?: NearestPage;
}

export interface NearestPage {
  readonly path: string;
  /* A page that is not listed (`false` or `'unlisted'`) is named only in the build log, never on a site page. */
  readonly published: Publication;
  readonly url: string;
}

/* A warning that does not fail the build. */
export interface Hint {
  readonly file: string;
  readonly message: string;
}

export interface Analysis {
  readonly bibliography: Bibliography;
  readonly edges: readonly Edge[];
  readonly externals: ReadonlyMap<string, string>;
  readonly ghosts: readonly Ghost[];
  readonly hints: readonly Hint[];
  readonly problems: readonly Problem[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * Parses markdown to an mdast tree with the same GFM extensions the renderer uses.
 * @param markdown - Markdown source.
 * @returns The syntax tree.
 */
export function parseMarkdown(markdown: string): Root {
  return parser.parse(markdown);
}

/**
 * The fragment ids github.com gives a document's headings.
 * @param markdown - Markdown source.
 * @returns The set of heading ids, with duplicates suffixed as github.com does.
 */
export function headingIds(markdown: string): ReadonlySet<string> {
  const slugger = new GithubSlugger();
  const ids = new Set<string>();
  visit(parseMarkdown(markdown), 'heading', (node: Heading) => {
    ids.add(slugger.slug(nodeText(node)));
  });

  return ids;
}

export function docId(doc: Doc): string {
  return `${doc.kind}:${doc.slug}`;
}

function isExternal(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith(siteOrigin);
}

/**
 * Collapses an external URL to its identity: lower-case scheme and host, no default port, no trailing slash, no fragment.
 * @param url - An absolute URL.
 * @returns The normalised URL string.
 */
export function normaliseExternal(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.slice(0, -1);
  }
  const text = parsed.toString();

  return parsed.pathname === '/' && parsed.search === '' ? text.slice(0, -1) : text;
}

const headingDepthH2 = 2;

interface Reference {
  readonly definitionId?: string;
  readonly footnoteDefId?: string;
  readonly line?: number;
  readonly text: string;
  readonly url: string;
}

interface SectionCutoff {
  readonly cutoff: DateParts;
  readonly startLine: number;
  /* Index into the post's Update sections; absent in the body. */
  readonly update?: number;
  /* Set under an Update heading whose date could not be read. */
  readonly invalid?: boolean;
}

interface MisorderedUpdate {
  readonly index: number;
  /* Position of its problem in the problem list. */
  readonly problem: number;
}

function references(tree: Root): Reference[] {
  const found: Reference[] = [];
  function collect(node: Root['children'][number] | Root, footnoteDefId: string | undefined): void {
    const currentFootnote = node.type === 'footnoteDefinition' ? node.identifier.toLowerCase() : footnoteDefId;
    if (node.type === 'link' || (node.type === 'image' && !isPhotoLink(node.url)) || node.type === 'definition') {
      const line = node.position?.start.line;
      const text = node.type === 'link' ? nodeText(node) : '';
      const definitionId = node.type === 'definition' ? node.identifier.toLowerCase() : undefined;
      found.push({
        ...(definitionId === undefined ? {} : { definitionId }),
        ...(currentFootnote === undefined ? {} : { footnoteDefId: currentFootnote }),
        ...(line === undefined ? {} : { line }),
        text,
        url: node.url,
      });
    }
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) {
        collect(child, currentFootnote);
      }
    }
  }
  collect(tree, undefined);

  return found;
}

function buildSectionCutoffs(options: { readonly doc: Doc; readonly docDate: string; readonly docDateParts: DateParts; readonly problems: Problem[]; readonly tree: Root; readonly updates: UpdateSection[]; readonly misordered: MisorderedUpdate[] }): readonly SectionCutoff[] {
  const { doc, docDate, docDateParts, misordered, problems, tree, updates } = options;
  const body = (startLine: number): SectionCutoff => ({ cutoff: docDateParts, startLine });
  const sections: SectionCutoff[] = [body(1)];
  let lastUpdate: DateParts | undefined;
  for (const child of tree.children) {
    if (child.type !== 'heading' || child.depth !== headingDepthH2) {
      continue;
    }
    const line = child.position?.start.line ?? 1;
    const heading = nodeText(child);
    const parsed = parseUpdateHeadingDate(heading);
    if (parsed === undefined) {
      sections.push(body(line));
      continue;
    }
    if (parsed === 'invalid') {
      problems.push({ file: doc.path, kind: 'invalid-update-date', line, message: `Update heading "${heading}" has an invalid or unrecognised date; use "## Update, <day month year>" or "## Update, <month year>"` });
      sections.push({ ...body(line), invalid: true });
      continue;
    }
    const index = updates.length;
    updates.push({ earliest: earliestIsoDate(parsed), heading, latest: latestIsoDate(parsed), needs: [] });
    if (latestIsoDate(parsed) < docDate) {
      misordered.push({ index, problem: problems.length });
      problems.push({ file: doc.path, kind: 'update-date-order', line, message: `Update heading date (${formatDateParts(parsed)}) precedes the post date (${docDate})` });
    } else if (lastUpdate !== undefined && latestIsoDate(parsed) < earliestIsoDate(lastUpdate)) {
      misordered.push({ index, problem: problems.length });
      problems.push({ file: doc.path, kind: 'update-date-order', line, message: `Update heading date (${formatDateParts(parsed)}) precedes an earlier Update heading (${formatDateParts(lastUpdate)})` });
    }
    sections.push({ cutoff: parsed, startLine: line, update: index });
    lastUpdate = parsed;
  }

  return sections;
}

function lookupSection(sections: readonly SectionCutoff[], line: number | undefined): SectionCutoff | undefined {
  let active = sections[0];
  if (line === undefined) {
    return active;
  }
  for (const section of sections) {
    if (section.startLine > line) {
      break;
    }
    active = section;
  }

  return active;
}

function earlierSection(a: SectionCutoff, b: SectionCutoff): SectionCutoff {
  return earlierDateCutoff(a.cutoff, b.cutoff) === a.cutoff ? a : b;
}

function buildEarliestDefinitionSections(tree: Root, sectionAt: (line: number | undefined) => SectionCutoff | undefined): ReadonlyMap<string, SectionCutoff> {
  const map = new Map<string, SectionCutoff>();
  visit(tree, (node) => {
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      const section = sectionAt(node.position?.start.line);
      if (section === undefined) {
        return;
      }
      const key = node.identifier.toLowerCase();
      const previous = map.get(key);
      map.set(key, previous === undefined ? section : earlierSection(previous, section));
    }
  });

  return map;
}

/**
 * Options for {@link analyse}.
 */
export interface AnalyseOptions {
  /* Parsed entries from `data/references.json`. */
  readonly references?: readonly BibliographyInput[];
}

/**
 * Resolves every reference in every document: body links and images, citations, topics and repos, checking bibliography completeness, conflicts and source dates.
 * @param model - The validated content model.
 * @param files - Every file path in the repository, so links to non-content files resolve.
 * @param options - Parsed entries from `data/references.json`.
 * @returns Bibliography, edges, ghosts, external URLs and the problems that fail the build.
 */
export function analyse(model: Model, files: ReadonlySet<string>, options: AnalyseOptions = {}): Analysis {
  const bibliography = buildBibliography(options.references ?? [], model);
  const problems: Problem[] = [...bibliography.problems];
  const edges: Edge[] = [];
  const externals = new Map<string, string>();
  const ghostReferrers = new Map<string, { state: Ghost['state']; target: string; referrers: Set<string> }>();
  const byPath = new Map(model.docs.map((d) => [d.path, d]));
  const byUrl = new Map(model.docs.map((d) => [d.url, d]));
  const redirectTo = new Map(model.docs.flatMap((d) => d.redirects.map((url) => [url, d] as const)));
  const lowered = new Map([...files].map((f) => [f.toLowerCase(), f]));
  const headings = new Map<string, ReadonlySet<string>>();
  const tagPaths = new Set<string>();

  const timelines = new Map<string, PostTimeline>(
    model.docs.flatMap((d) => (d.kind === 'post' && d.date !== undefined ? [[d.path, { body: [], date: d.date, hasFrontDate: d.data.date !== undefined, inbound: [], path: d.path, updates: [] }] as const] : [])),
  );
  /* Suggestions need every post's dated links, so they are attached after the last document is read. */
  const fixes: { readonly problem: number; readonly suggest: () => string[] }[] = [];

  function record(doc: Doc, section: SectionCutoff, need: Need): void {
    const timeline = timelines.get(doc.path);
    /* A heading with a bad date lends its section no date of its own, so what it cites constrains nothing until it is fixed. */
    if (timeline === undefined || section.invalid === true) {
      return;
    }
    (section.update === undefined ? timeline.body : timeline.updates[section.update]?.needs)?.push(need);
  }

  function fail(problem: Problem, suggest: () => string[]): void {
    fixes.push({ problem: problems.length, suggest });
    problems.push(problem);
  }

  function lateCitation(late: { readonly problem: Problem; readonly doc: Doc; readonly section: SectionCutoff; readonly need: Need }, extra: () => string[] = () => []): void {
    const { doc, need, problem, section } = late;
    if (section.invalid === true) {
      fail(problem, () => ['Fix the Update heading date above this first']);

      return;
    }
    fail(problem, () => {
      const timeline = timelines.get(doc.path);

      return timeline === undefined ? [] : [...suggestForLateCitation(timeline, { movable: problem.line !== undefined, need, section: section.update }), ...extra()];
    });
  }

  function idsOf(doc: Doc): ReadonlySet<string> {
    const cached = headings.get(doc.path);
    if (cached !== undefined) {
      return cached;
    }
    const ids = headingIds(doc.body);
    headings.set(doc.path, ids);

    return ids;
  }

  function ghost(id: string, target: string, state: Ghost['state'], referrer: string): void {
    const entry = ghostReferrers.get(id) ?? { referrers: new Set<string>(), state, target };
    entry.referrers.add(referrer);
    ghostReferrers.set(id, entry);
  }

  function checkFragment(doc: Doc, target: Doc, fragment: string, reference: Reference): void {
    if (fragment === '') {
      return;
    }
    if (!isPublished(target)) {
      problems.push({ file: doc.path, kind: 'fragment-into-unpublished', ...(reference.line === undefined ? {} : { line: reference.line }), message: `#${fragment} points into an unpublished page` });
    } else if (!idsOf(target).has(fragment)) {
      problems.push({ file: doc.path, kind: 'missing-fragment', ...(reference.line === undefined ? {} : { line: reference.line }), message: `${target.path} has no heading #${fragment}` });
    }
  }

  /* A post is written at its date, or at an Update heading's date inside an Update section, so a link to a post dated later points at something that did not exist yet. */
  function checkOrder(check: { readonly section: SectionCutoff | undefined; readonly doc: Doc; readonly reference: Reference; readonly targetPath: string }): void {
    const { doc, reference, section, targetPath } = check;
    const targetDate = filenameDate(targetPath);
    const targetParts = targetDate === undefined ? undefined : parseIsoDate(targetDate);
    if (doc.kind !== 'post' || section === undefined || targetDate === undefined || targetParts === undefined || targetPath === doc.path) {
      return;
    }
    const { cutoff } = section;
    const need = { label: targetPath, required: targetDate };
    record(doc, section, need);
    if (section.invalid !== true) {
      timelines.get(targetPath)?.inbound.push({ cutoff: earliestIsoDate(cutoff), from: doc.path });
    }
    const verdict = compareSourceDate(targetParts, cutoff);
    if (verdict === 'ok') {
      return;
    }
    const relation = verdict === 'later' ? `which is dated later (${targetDate})` : `whose date (${targetDate}) cannot be shown to precede ${formatDateParts(cutoff)}`;
    const problem = { file: doc.path, kind: 'link-to-later-post', ...(reference.line === undefined ? {} : { line: reference.line }), message: `${doc.path} (${formatDateParts(cutoff)}) links to ${targetPath}, ${relation}` };
    lateCitation({ doc, need, problem, section }, () => {
      const target = timelines.get(targetPath);

      return target === undefined ? [`Or date the unwritten post's filename on or before ${earliestIsoDate(cutoff)}`] : [suggestEarlierTarget(target, earliestIsoDate(cutoff))];
    });
  }

  function checkSourceOrder(check: { readonly section: SectionCutoff | undefined; readonly doc: Doc; readonly entry: ResolvedReference | undefined; readonly fullMatch: ResolvedReference | undefined; readonly label: string; readonly line: number | undefined }): void {
    const { doc, entry, fullMatch, label, line, section } = check;
    const where = line === undefined ? {} : { line };
    if (entry === undefined) {
      if (isPublished(doc) && fullMatch !== undefined) {
        problems.push({ file: doc.path, kind: 'unpublished-citation-source', ...where, message: `citation "${fullMatch.id}" (${label}) is only defined in an unpublished draft; move it to data/references.json` });
      } else {
        problems.push({ file: doc.path, kind: 'missing-bibliography-entry', ...where, message: `${label} has no entry in data/references.json or a footnote` });
      }

      return;
    }
    if (entry.issued === undefined) {
      problems.push({ file: doc.path, kind: 'missing-source-date', ...where, message: `source "${entry.id}" (${label}) has no attributed issued date` });

      return;
    }
    if (doc.kind === 'post' && section !== undefined) {
      const { cutoff } = section;
      const need = { label, required: latestIsoDate(entry.issued) };
      record(doc, section, need);
      const verdict = compareSourceDate(entry.issued, cutoff);
      if (verdict === 'later') {
        lateCitation({ doc, need, problem: { file: doc.path, kind: 'link-to-later-source', ...where, message: `${doc.path} (${formatDateParts(cutoff)}) links to ${label}, which is dated later (${formatDateParts(entry.issued)})` }, section });
      } else if (verdict === 'ambiguous') {
        const problem = { file: doc.path, kind: 'ambiguous-source-date', ...where, message: `${doc.path} (${formatDateParts(cutoff)}) links to ${label}, whose date (${formatDateParts(entry.issued)}) is too coarse to verify it precedes ${formatDateParts(cutoff)}; supply month/day` };
        lateCitation({ doc, need, problem, section });
      }
    }
  }

  for (const doc of model.docs) {
    const from = docId(doc);
    const tree = parseMarkdown(doc.body);
    const pub = isPublished(doc);
    const urlLookup = pub ? bibliography.publicByUrl : bibliography.byUrl;
    const idLookup = pub ? bibliography.publicById : bibliography.byId;
    const docDateParts = doc.kind === 'post' && doc.date !== undefined ? parseIsoDate(doc.date) : undefined;
    const misordered: MisorderedUpdate[] = [];
    const timeline = timelines.get(doc.path);
    const sections = doc.date !== undefined && docDateParts !== undefined && timeline !== undefined ? buildSectionCutoffs({ doc, docDate: doc.date, docDateParts, misordered, problems, tree, updates: timeline.updates }) : [];
    for (const { index, problem } of misordered) {
      fixes.push({ problem, suggest: () => (timeline === undefined ? [] : suggestForUpdateOrder(timeline, index)) });
    }
    const sectionAt = (line: number | undefined): SectionCutoff | undefined => lookupSection(sections, line);
    const bodySection = sections[0];
    const footnoteUses = citedFootnoteIds(tree);
    const earliestFootnoteSection = new Map<string, SectionCutoff>();
    for (const use of footnoteUses) {
      const section = sectionAt(use.line);
      if (section === undefined) {
        continue;
      }
      const key = use.id.toLowerCase();
      const previous = earliestFootnoteSection.get(key);
      earliestFootnoteSection.set(key, previous === undefined ? section : earlierSection(previous, section));
    }
    const earliestDefinitionSection = buildEarliestDefinitionSections(tree, sectionAt);
    for (const link of captures(tree)) {
      if (link.url !== link.canonical) {
        problems.push({ file: doc.path, kind: 'wayback-format', line: link.line, message: link.canonical ?? `Expected a 14-digit timestamp and original URL in ${link.url}` });
      }
    }
    const localLinkDefs = localLinkDefinitionIds(tree);
    for (const use of footnoteUses) {
      const key = use.id.toLowerCase();
      const entry = idLookup.get(key);
      const fullMatch = bibliography.byId.get(key);
      if (entry === undefined && fullMatch === undefined) {
        problems.push({ file: doc.path, kind: 'unknown-citation', ...(use.line === undefined ? {} : { line: use.line }), message: `no reference with id ${use.id} in data/references.json or local footnotes` });
        continue;
      }
      checkSourceOrder({ section: sectionAt(use.line), doc, entry, fullMatch, label: `[^${use.id}]`, line: use.line });
      if (entry?.URL !== undefined) {
        const normal = normaliseExternal(entry.URL);
        externals.set(normal, externals.get(normal) ?? entry.title ?? normal);
        edges.push({ from, kind: 'external', to: `external:${normal}` });
      }
    }
    for (const use of citedReferenceLinks(tree, localLinkDefs)) {
      const fullMatch = bibliography.byId.get(use.id) ?? bibliography.byId.get(use.id.toLowerCase());
      if (fullMatch === undefined) {
        continue;
      }
      const entry = idLookup.get(use.id) ?? idLookup.get(use.id.toLowerCase());
      checkSourceOrder({ section: sectionAt(use.line), doc, entry, fullMatch, label: `[${use.id}]`, line: use.line });
      if (entry?.URL !== undefined) {
        const normal = normaliseExternal(entry.URL);
        externals.set(normal, externals.get(normal) ?? entry.title ?? normal);
        edges.push({ from, kind: 'external', to: `external:${normal}` });
      }
    }
    for (const reference of references(tree)) {
      const where = reference.line === undefined ? {} : { line: reference.line };
      const refSection =
        reference.footnoteDefId !== undefined
          ? (earliestFootnoteSection.get(reference.footnoteDefId) ?? bodySection)
          : reference.definitionId !== undefined
            ? (earliestDefinitionSection.get(reference.definitionId) ?? bodySection)
            : sectionAt(reference.line);
      if (isExternal(reference.url)) {
        if (/^https?:/i.test(reference.url)) {
          const unwrapped = unwrapArchive(reference.url);
          const normal = normaliseExternal(unwrapped);
          const key = bibliographyUrlKey(reference.url);
          checkSourceOrder({ section: refSection, doc, entry: urlLookup.get(key), fullMatch: bibliography.byUrl.get(key), label: unwrapped, line: reference.line });
          externals.set(normal, externals.get(normal) ?? (reference.text || normal));
          edges.push({ from, kind: 'external', to: `external:${normal}` });
        }
        continue;
      }
      const raw = reference.url.startsWith(siteOrigin) ? reference.url.slice(siteOrigin.length) : reference.url;
      const [pathPart = '', fragmentRaw = ''] = raw.split('#', 2);
      const fragment = decodeURIComponent(fragmentRaw);
      if (pathPart === '') {
        if (fragment !== '' && !idsOf(doc).has(fragment)) {
          problems.push({ file: doc.path, kind: 'missing-fragment', ...where, message: `no heading #${fragment} in this file` });
        }
        continue;
      }
      if (pathPart.startsWith('/')) {
        const site = byUrl.get(pathPart);
        if (site !== undefined) {
          edges.push({ from, kind: 'link', to: docId(site) });
          checkOrder({ section: refSection, doc, reference, targetPath: site.path });
          checkFragment(doc, site, fragment, reference);
        } else if (redirectTo.has(pathPart)) {
          problems.push({ file: doc.path, kind: 'link-to-redirect', ...where, message: `${pathPart} only redirects; link to ${String(redirectTo.get(pathPart)?.url)} instead` });
        } else if (!generatedRoutes.includes(pathPart)) {
          problems.push({ file: doc.path, kind: 'unknown-site-url', ...where, message: `${pathPart} is not a page on this site` });
        }
        continue;
      }
      const joined = posix.normalize(posix.join(posix.dirname(doc.path), decodeURIComponent(pathPart)));
      if (joined.startsWith('..')) {
        problems.push({ file: doc.path, kind: 'escapes-tree', ...where, message: `${reference.url} leaves the repository` });
        continue;
      }
      if (files.has(joined)) {
        const target = byPath.get(joined);
        if (target !== undefined) {
          edges.push({ from, kind: 'link', to: docId(target) });
          checkOrder({ section: refSection, doc, reference, targetPath: target.path });
          checkFragment(doc, target, fragment, reference);
        }
        continue;
      }
      const actual = lowered.get(joined.toLowerCase());
      if (actual !== undefined) {
        problems.push({ file: doc.path, kind: 'case-mismatch', ...where, message: `${reference.url} is ${actual} on disk` });
        continue;
      }
      const located = joined.endsWith('.md') ? locate(joined) : undefined;
      if (located === undefined) {
        problems.push({ file: doc.path, kind: 'missing-target', ...where, message: `${reference.url} does not exist and is not a valid content path` });
        continue;
      }
      checkOrder({ section: refSection, doc, reference, targetPath: joined });
      if (isArchiveYearUrl(located.url)) {
        problems.push({ file: doc.path, kind: 'reserved-url', ...where, message: `${joined} does not exist, and its placeholder would be served at ${located.url}, the archive page for that year; choose a filename slug that is not a year` });
        continue;
      }
      const taken = byUrl.get(located.url) ?? redirectTo.get(located.url);
      if (taken !== undefined) {
        problems.push({ file: doc.path, kind: 'ghost-collision', ...where, message: `${joined} does not exist, and its placeholder would be served at ${located.url}, where ${taken.path} is already served or redirects from; link to ${taken.path} or choose another filename` });
        continue;
      }
      ghost(`${located.kind}:${located.slug}`, joined, 'missing', from);
      edges.push({ from, kind: 'link', to: `${located.kind}:${located.slug}` });
      if (fragment !== '') {
        problems.push({ file: doc.path, kind: 'fragment-into-ghost', ...where, message: `#${fragment} points into a page that does not exist yet` });
      }
    }
    for (const tag of doc.data.tags) {
      edges.push({ from, kind: 'tag', to: `tag:${tag}` });
      tagPaths.add(tag);
    }
    for (const repo of doc.data.repos) {
      const repoUrl = `https://github.com/${repo.repo}`;
      const key = bibliographyUrlKey(repoUrl);
      checkSourceOrder({ section: bodySection, doc, entry: urlLookup.get(key), fullMatch: bibliography.byUrl.get(key), label: repoUrl, line: undefined });
      edges.push({ from, kind: 'repo', to: `repo:${repo.repo}` });
    }
  }

  for (const { problem, suggest } of fixes) {
    const found = problems[problem];
    if (found !== undefined) {
      problems[problem] = { ...found, suggestions: suggest() };
    }
  }

  for (const path of tagPaths) {
    for (const ancestor of ancestorsOf(path)) {
      tagPaths.add(ancestor);
    }
  }
  for (const path of tagPaths) {
    const parent = parentOf(path);
    if (parent !== undefined) {
      edges.push({ from: `tag:${path}`, kind: 'parent', to: `tag:${parent}` });
    }
  }

  const docById = new Map(model.docs.map((doc) => [docId(doc), doc]));
  const hints: Hint[] = [];
  const ghosts = [...ghostReferrers].map(([id, entry]) => {
    const kind = id.slice(0, id.indexOf(':'));
    const slug = id.slice(id.indexOf(':') + 1);
    const candidates = model.docs.filter((doc) => doc.kind === kind);
    /* A link names a file, so a near miss is a near miss of a filename slug, whatever URL that file is served at. */
    const near = nearestSlug(slug, candidates.map((doc) => doc.fileSlug));
    const match = near === undefined ? undefined : candidates.find((doc) => doc.fileSlug === near);
    const referrers = [...entry.referrers].sort();
    if (match === undefined) {
      return { id, referrers, state: entry.state, target: entry.target };
    }
    for (const referrer of referrers) {
      hints.push({ file: docById.get(referrer)?.path ?? referrer, message: `${entry.target} is not written; did you mean ${match.path}?` });
    }

    return { id, nearest: { path: match.path, published: match.published, url: match.url }, referrers, state: entry.state, target: entry.target };
  });

  return { bibliography, edges, externals, ghosts, hints, problems };
}

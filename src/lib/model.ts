import matter from 'gray-matter';


import { aliasForms, unfoldableCharacters } from './alias';
import type { AliasForms } from './alias';
import { isArchiveYearUrl } from './archive';
import { ContentError } from './problems';
import type { Problem } from './problems';
import { filenameDate, overridableKinds, replaceLastSegment, resolveLocation, urlFor } from './paths';
import type { Kind } from './paths';
import { frontMatter, repoEntry } from './schema';
import { titleCase } from './title-case';
import type { FrontMatter, Publication, RepoEntry } from './schema';

export interface Doc {
  /* The `aliases` front matter in both forms, in the order written. Each slug is also in `redirects`. */
  readonly aliases: readonly AliasForms[];
  readonly body: string;
  /* `YYYY-MM-DD` from a post's filename, the one place a post's date is spelled. */
  readonly date?: string;
  readonly data: FrontMatter;
  readonly kind: Kind;
  readonly path: string;
  /* The slug the filename alone gives, which is how links in prose, written as file paths, name the document. */
  readonly fileSlug: string;
  readonly published: Publication;
  /* Site paths that redirect here: the filename's own URL when `slug` overrides it, then each `redirectFrom` slug's URL, then each alias slug's URL. */
  readonly redirects: readonly string[];
  /* The URL slug: the `slug` front-matter override, else the filename's. */
  readonly slug: string;
  readonly title: string;
  readonly url: string;
}

/**
 * A tag that has its own `topics/<slug>.md` page: the page supplies its title and description.
 */
export interface Topic {
  readonly description: string;
  readonly published: Publication;
  readonly slug: string;
  readonly title: string;
  /* Repo-relative path of the topic's page. */
  readonly page: string;
}

export interface Model {
  readonly docs: readonly Doc[];
  readonly repos: ReadonlyMap<string, RepoEntry>;
  readonly topics: ReadonlyMap<string, Topic>;
}

export interface Sources {
  /* Repo-relative markdown path to file text. */
  readonly files: ReadonlyMap<string, string>;
  /* Parsed `data/repos.json`, or an empty array. */
  readonly repos: readonly unknown[];
}

/** Any entry carrying a publication state. */
export interface Publishable {
  readonly published: Publication;
}

/**
 * Whether a document or topic is served on the site (either listed or unlisted).
 * @param entry - Any entry carrying a `published` field.
 * @returns True when `published` is `true` or `'unlisted'`.
 */
export function isPublished(entry: Publishable): boolean {
  return entry.published !== false;
}

/**
 * Whether a document or topic is publicly listed across indexes, listings, search and the graph.
 * @param entry - Any entry carrying a `published` field.
 * @returns True only when `published` is `true`.
 */
export function isListed(entry: Publishable): boolean {
  return entry.published === true;
}

/**
 * Whether a document or topic is served at its direct URL without appearing in public listings, search or the graph.
 * @param entry - Any entry carrying a `published` field.
 * @returns True only when `published` is `'unlisted'`.
 */
export function isUnlisted(entry: Publishable): boolean {
  return entry.published === 'unlisted';
}

/**
 * Whether a tag name is a topic: a listed published page exists for it, which is what gives it a title and description. Every other name is a plain tag, and a name is never both; an unlisted topic page does not turn a tag into a listed topic.
 * @param model - The content model.
 * @param path - A tag path such as `ai/ml`.
 * @returns True when a listed topic page exists for exactly that path.
 */
export function isTopic(model: Model, path: string): boolean {
  const topic = model.topics.get(path);

  return topic !== undefined && isListed(topic);
}

/**
 * The URL clashes among documents: two documents, or a document and a redirect, at one site path, and a document or redirect at an archive year's page.
 * @param docs - Every document.
 * @returns One problem per clash, naming every file involved.
 */
function urlProblems(docs: readonly Doc[]): Problem[] {
  const problems: Problem[] = [];
  const owners = new Map<string, string[]>();
  for (const doc of docs) {
    for (const url of [doc.url, ...doc.redirects]) {
      owners.set(url, [...(owners.get(url) ?? []), doc.path]);
      if (isArchiveYearUrl(url)) {
        problems.push({ file: doc.path, kind: 'reserved-url', message: `${url} is the archive page for its year, so ${url === doc.url ? 'the document' : 'a redirect'} cannot be served there; choose a slug that is not a year` });
      }
    }
  }
  for (const [url, paths] of owners) {
    const [first, ...rest] = [...new Set(paths)].sort();
    if (first !== undefined && rest.length > 0) {
      problems.push({ file: first, kind: 'url-collision', message: `${url} is claimed by ${[first, ...rest].join(' and ')}, as a page or a redirect; give each a distinct slug` });
    }
  }

  return problems;
}

/* What an alias must not repeat: the URLs that already redirect to its page, and the page's own URL and title; and where an alias slug's redirect is served. */
interface AliasOwner {
  readonly redirects: readonly string[];
  readonly title: string;
  readonly url: string;
  /* The site path a slug in place of the page's last URL segment is served at. */
  readonly urlOf: (segment: string) => string;
}

/**
 * Checks one document's aliases against each other and against the document itself, leaving clashes with other documents and reserved URLs to the URL check every redirect goes through.
 * @param file - The document's path, for the problems.
 * @param written - The aliases as written in front matter.
 * @param owner - The document's URL, title, the redirects it has before its aliases and where a slug beside it is served.
 * @returns The usable aliases in both forms, in the order written, and a problem for each other one.
 */
function checkAliases(file: string, written: readonly string[], owner: AliasOwner): { readonly aliases: readonly AliasForms[]; readonly problems: readonly Problem[] } {
  const kept: AliasForms[] = [];
  const problems: Problem[] = [];
  const titleSlug = aliasForms(owner.title).slug;
  const taken = new Set(owner.redirects);
  for (const alias of written) {
    const forms = aliasForms(alias);
    const unfoldable = unfoldableCharacters(alias);
    if (/[/\\]/u.test(alias)) {
      problems.push({ file, kind: 'alias-path', message: `alias "${alias}" holds a path separator; an alias names one URL segment beside the page` });
    } else if (unfoldable.length > 0) {
      problems.push({ file, kind: 'alias-not-ascii', message: `alias "${alias}" holds ${unfoldable.join(', ')}, which has no ASCII form for its slug; spell the alias in letters that do` });
    } else if (forms.slug === '') {
      problems.push({ file, kind: 'alias-empty', message: `alias "${alias}" has no letters or digits, so it has no slug` });
    } else if (owner.urlOf(forms.slug) === owner.url || forms.slug === titleSlug) {
      problems.push({ file, kind: 'alias-redundant', message: `alias "${alias}" is the page's own ${forms.slug === titleSlug ? 'title' : 'slug'}, which already names it; remove it` });
    } else if (taken.has(owner.urlOf(forms.slug))) {
      problems.push({ file, kind: 'alias-repeated', message: `alias "${alias}" comes to the slug ${forms.slug}, which another alias, a redirectFrom slug or the filename already redirects from; remove the repeat` });
    } else {
      taken.add(owner.urlOf(forms.slug));
      kept.push(forms);
    }
  }

  return { aliases: kept, problems };
}

function repoTitle(slug: string): string {
  return slug;
}

/**
 * Builds the content model from file text, failing with every problem found.
 * @param sources - The markdown files and the repo registry.
 * @returns The validated documents, the topic pages and the repo registry.
 * @throws ContentError - when any front matter or registry entry is invalid or conflicts.
 */
export function buildModel(sources: Sources): Model {
  const problems: Problem[] = [];
  const docs: Doc[] = [];

  for (const [path, text] of sources.files) {
    if (resolveLocation(path, undefined) === undefined) {
      continue;
    }
    const parsed = matter(text);
    const result = frontMatter.safeParse(parsed.data);
    if (!result.success) {
      for (const issue of result.error.issues) {
        problems.push({ file: path, kind: 'front-matter', message: `${issue.path.join('.') || '(root)'}: ${issue.message}` });
      }
      continue;
    }
    const data = result.data;
    const located = resolveLocation(path, data.slug);
    if (located === undefined) {
      continue;
    }
    const written = data.title ?? (located.kind === 'repo' ? repoTitle(located.slug) : undefined);
    /* A topic is shown in title case wherever its name appears, whatever case it was written in. */
    const title = located.kind === 'topic' && written !== undefined ? titleCase(written) : written;
    if (title === undefined) {
      problems.push({ file: path, kind: 'front-matter', message: 'title is required' });
      continue;
    }
    if (located.kind === 'post') {
      const fileDate = filenameDate(path);
      if (data.date !== undefined && data.date !== fileDate) {
        problems.push({ file: path, kind: 'front-matter', message: `date ${data.date} does not match the filename date ${String(fileDate)}` });
      }
    }
    if (!overridableKinds.has(located.kind) && (data.slug !== undefined || data.redirectFrom.length > 0 || data.aliases.length > 0)) {
      problems.push({ file: path, kind: 'slug-not-allowed', message: `a ${located.kind} takes its URL from its path, so it cannot carry slug, redirectFrom or aliases` });
      continue;
    }
    const urlOfSlug = (segment: string): string => urlFor(located.kind, replaceLastSegment(located.fileSlug, segment));
    const redirects = [...(located.url === located.fileUrl ? [] : [located.fileUrl]), ...data.redirectFrom.map(urlOfSlug)];
    if (data.slug !== undefined && located.url === located.fileUrl) {
      problems.push({ file: path, kind: 'redundant-slug', message: `slug ${data.slug} is what the filename already gives; remove it` });
    }
    if (redirects.includes(located.url)) {
      problems.push({ file: path, kind: 'redundant-slug', message: `redirectFrom lists the current slug ${located.slug}; remove it` });
    }
    if (new Set(redirects).size < redirects.length) {
      problems.push({ file: path, kind: 'redundant-slug', message: 'redirectFrom repeats a slug, or lists the filename slug, which already redirects; remove the repeat' });
    }
    const { aliases, problems: aliasErrors } = checkAliases(path, data.aliases, { redirects, title, url: located.url, urlOf: urlOfSlug });
    problems.push(...aliasErrors);
    redirects.push(...aliases.map((alias) => urlOfSlug(alias.slug)));
    const date = located.kind === 'post' ? filenameDate(path) : undefined;
    docs.push({ aliases, body: parsed.content, ...(date === undefined ? {} : { date }), data, fileSlug: located.fileSlug, kind: located.kind, path, published: data.published, redirects, slug: located.slug, title, url: located.url });
  }

  problems.push(...urlProblems(docs));

  const topics = new Map<string, Topic>();
  for (const doc of docs) {
    if (doc.kind !== 'topic') {
      continue;
    }
    topics.set(doc.slug, { description: doc.data.description ?? doc.title, page: doc.path, published: doc.published, slug: doc.slug, title: doc.title });
  }

  const repos = new Map<string, RepoEntry>();
  for (const raw of sources.repos) {
    const result = repoEntry.safeParse(raw);
    if (!result.success) {
      problems.push({ file: 'data/repos.json', kind: 'schema', message: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      continue;
    }
    if (repos.has(result.data.repo)) {
      problems.push({ file: 'data/repos.json', kind: 'duplicate', message: `repo ${result.data.repo} is defined more than once` });
      continue;
    }
    repos.set(result.data.repo, result.data);
  }
  for (const doc of docs) {
    if (doc.kind !== 'repo') {
      continue;
    }
    const entry = repos.get(doc.slug);
    if (entry?.role !== undefined && doc.data.role !== undefined && entry.role !== doc.data.role) {
      problems.push({ file: doc.path, kind: 'conflict', message: `role ${doc.data.role} conflicts with data/repos.json (${entry.role})` });
    }
    if (entry?.description !== undefined && doc.data.description !== undefined && entry.description !== doc.data.description) {
      problems.push({ file: doc.path, kind: 'conflict', message: 'description conflicts with data/repos.json' });
    }
  }

  if (problems.length > 0) {
    throw new ContentError(problems);
  }

  return { docs, repos, topics };
}

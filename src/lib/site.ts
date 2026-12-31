import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { analyse, docId } from './analyse';
import { buildArchive, publishedPosts } from './archive';
import { backlinksByUrl } from './backlinks';
import type { Period } from './archive';
import { graphTitleForUrl } from './bibliography';
import type { Bibliography } from './bibliography';
import { parseReferences } from './citations';
import type { Analysis } from './analyse';
import { buildGraph, ghostNode } from './graph';
import type { Graph, GraphNode } from './graph';
import { collectByPath } from './listing';
import { fetchedDataDirectory, loadSources, treeFingerprint } from './load';
import { buildModel, isListed, isPublished, isTopic } from './model';
import type { Doc, Model } from './model';
import { ContentError } from './problems';
import { buildTimeline } from './timeline';
import { postEvents, updateEvents, workEvents } from './events';
import type { TimelineYear } from './timeline';

export interface Site {
  /* The years, months and days that have listed published posts, by site path. */
  readonly archive: ReadonlyMap<string, Period>;
  readonly analysis: Analysis;
  /* The listed published posts and pages that link to each document, by the document's site path: the other half of each link written in prose, found rather than written. */
  readonly backlinks: ReadonlyMap<string, readonly Doc[]>;
  readonly graph: Graph;
  readonly model: Model;
  /* The merged, deduplicated bibliography combining `data/references.json` and local footnotes. */
  readonly bibliography: Bibliography;
  /* Published documents served at their URLs (both listed and unlisted), by URL. */
  readonly published: ReadonlyMap<string, Doc>;
  /* The published document each former URL or alias redirects to, by that URL: a filename URL a `slug` overrides, each `redirectFrom` slug and each alias slug. A draft has none, and an unlisted document's redirects do not expose it in search or the graph. */
  readonly redirects: ReadonlyMap<string, Doc>;
  /* Ghost nodes by URL: pages that stand where something is not written yet or is unpublished. */
  readonly ghosts: ReadonlyMap<string, GraphNode>;
  /* The listed published page a ghost is a near miss of, by the ghost's URL. Drafts and unlisted pages are never offered, so a ghost reveals nothing about them. */
  readonly ghostSuggestions: ReadonlyMap<string, Doc>;
  /* Every name a listed published document carries, with its ancestors, mapped to the listed published documents under it, split into the names that have a listed topic page and the ones that do not, so no name is in both. */
  readonly tags: ReadonlyMap<string, readonly Doc[]>;
  readonly topics: ReadonlyMap<string, readonly Doc[]>;
  /* The listed published posts by year and month, newest first, for the posts page. */
  readonly postsTimeline: readonly TimelineYear[];
  /* Every event by year and month, newest first: those posts, their updates, and the author's repositories, releases and gists that they cite or name. */
  readonly timeline: readonly TimelineYear[];
}

let cached: { readonly outcome: Outcome; readonly root: string } | undefined;

/* What loading the site from one root came to: the site, or the error that stopped it. */
type Outcome = { readonly site: Site } | { readonly error: unknown };

/* A failure to load the site, recorded on disk for the other processes started by the same parent: the Next.js dev server asks a new worker process for a route's static params on every request until they succeed, and without the record each would load and analyse the whole site again. */
const failureSchema = z.object({
  fingerprint: z.string(),
  message: z.string(),
  parent: z.number(),
  problems: z.array(z.object({ file: z.string(), kind: z.string(), line: z.number().exactOptional(), message: z.string(), suggestions: z.array(z.string()).readonly().exactOptional() })).optional(),
});

/* The failure record's path under the uncommitted cache directory, which the content walk skips. */
function failurePath(root: string): string {
  return join(root, fetchedDataDirectory, 'site-failure.json');
}

/* The failure a sibling process recorded for this exact tree, as the error to throw, or undefined when there is none. */
function recordedFailure(root: string, fingerprint: string): Error | undefined {
  const path = failurePath(root);
  if (!existsSync(path)) {
    return undefined;
  }
  const record = failureSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (record.fingerprint !== fingerprint || record.parent !== process.ppid) {
    return undefined;
  }

  return record.problems === undefined ? new Error(record.message) : new ContentError(record.problems);
}

function recordFailure(root: string, fingerprint: string, error: unknown): void {
  const record: z.infer<typeof failureSchema> = {
    fingerprint,
    message: error instanceof Error ? error.message : String(error),
    parent: process.ppid,
    ...(error instanceof ContentError ? { problems: [...error.problems] } : {}),
  };
  mkdirSync(join(root, fetchedDataDirectory), { recursive: true });
  writeFileSync(failurePath(root), `${JSON.stringify(record)}\n`);
}

/**
 * Loads the whole site once per process: files, model, link analysis and graph. A failure is remembered as well as a success, and is also recorded for the other processes with the same parent while no file of the tree changes, so a dev server serving content that fails answers every later request with the same error, from whichever worker, instead of loading and analysing the whole site again for each one.
 * @returns The site, memoised for the process.
 * @throws ContentError - when front matter or a definition is invalid.
 * @throws Error - listing every broken internal reference.
 */
export function getSite(): Site {
  const outcome = outcomeFor(process.env.SITE_ROOT ?? process.cwd());
  if ('error' in outcome) {
    throw outcome.error;
  }

  return outcome.site;
}

function outcomeFor(root: string): Outcome {
  if (cached?.root === root) {
    return cached.outcome;
  }
  const fingerprint = treeFingerprint(root);
  const recorded = recordedFailure(root, fingerprint);
  let outcome: Outcome;
  if (recorded === undefined) {
    try {
      outcome = { site: loadSite(root) };
    } catch (error) {
      recordFailure(root, fingerprint, error);
      outcome = { error };
    }
  } else {
    outcome = { error: recorded };
  }
  cached = { outcome, root };

  return outcome;
}

function loadSite(root: string): Site {
  const { allFiles, externalTitles, references, sources } = loadSources(root);
  const entries = parseReferences(references);
  const model = buildModel(sources);
  const analysis = analyse(model, allFiles, { references: entries });
  if (analysis.problems.length > 0) {
    throw new ContentError(analysis.problems);
  }
  for (const hint of analysis.hints) {
    process.stderr.write(`warning ${hint.file}: ${hint.message}\n`);
  }
  const mergedTitles = new Map<string, string>(externalTitles);
  for (const url of analysis.externals.keys()) {
    const bibTitle = graphTitleForUrl(analysis.bibliography, url);
    if (bibTitle !== undefined) {
      mergedTitles.set(url, bibTitle);
    }
  }
  const graph = buildGraph(model, analysis, mergedTitles);
  const published = new Map(model.docs.filter(isPublished).map((d) => [d.url, d]));
  const redirects = new Map([...published.values()].flatMap((doc) => doc.redirects.map((url) => [url, doc] as const)));
  const visible = [...published.values()].filter((d) => isListed(d) && (d.kind === 'post' || d.kind === 'page'));
  const named = collectByPath(visible, (d) => d.data.tags);
  const tags = new Map([...named].filter(([path]) => !isTopic(model, path)));
  const topics = new Map([...named].filter(([path]) => isTopic(model, path)));
  const publishedIds = new Set(model.docs.filter(isPublished).map(docId));
  const ghosts = new Map(graph.nodes.filter((n) => n.kind === 'ghost').map((n) => [n.url, n]));
  /* An unlisted page can still link to a draft or unwritten page; give those targets a placeholder page so the links do not 404, without adding them to the public graph. */
  for (const edge of analysis.edges) {
    if (edge.kind !== 'link' || !publishedIds.has(edge.from) || publishedIds.has(edge.to)) {
      continue;
    }
    const node = ghostNode(edge.to);
    const topicMatch = /^\/topics\/(.+)\/$/.exec(node.url)?.[1];
    if (!ghosts.has(node.url) && !published.has(node.url) && !redirects.has(node.url) && (topicMatch === undefined || !tags.has(topicMatch))) {
      ghosts.set(node.url, node);
    }
  }
  const ghostUrls = new Map([...ghosts.values()].map((n) => [n.id, n.url]));
  const ghostSuggestions = new Map(
    analysis.ghosts.flatMap((ghost) => {
      const url = ghostUrls.get(`ghost:${ghost.id}`);
      const suggestion = ghost.nearest !== undefined && isListed(ghost.nearest) ? published.get(ghost.nearest.url) : undefined;

      return url === undefined || suggestion === undefined ? [] : [[url, suggestion] as const];
    }),
  );

  const posts = publishedPosts(model.docs);
  const postIds = new Set(posts.map(docId));
  const cited = [...analysis.edges.filter((edge) => edge.kind === 'external' && postIds.has(edge.from)).map((edge) => edge.to.slice('external:'.length)), ...posts.flatMap((post) => post.data.repos.map(({ repo }) => `https://github.com/${repo}`))];

  return {
    archive: buildArchive(posts),
    analysis,
    backlinks: backlinksByUrl(model, analysis),
    bibliography: analysis.bibliography,
    ghostSuggestions,
    ghosts,
    graph,
    model,
    postsTimeline: buildTimeline(postEvents(posts)),
    published,
    redirects,
    tags,
    timeline: buildTimeline([...postEvents(posts), ...updateEvents(posts), ...workEvents(cited, analysis.bibliography)]),
    topics,
  };
}

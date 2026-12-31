import { docId } from './analyse';
import type { Analysis } from './analyse';
import { isListed } from './model';
import type { Doc, Model } from './model';

/**
 * The listed published documents that link to each document, found from the same link edges the graph uses.
 * @param model - The content model.
 * @param analysis - The resolved references from `analyse`.
 * @returns Each target's site path mapped to its referrers, newest first and then by title. Only listed published posts and pages count as referrers, so a draft or an unlisted page never shows up, and a document is never its own referrer.
 */
export function backlinksByUrl(model: Model, analysis: Analysis): ReadonlyMap<string, readonly Doc[]> {
  const referrers = new Map(model.docs.filter((doc) => isListed(doc) && (doc.kind === 'post' || doc.kind === 'page')).map((doc) => [docId(doc), doc]));
  const targets = new Map(model.docs.map((doc) => [docId(doc), doc]));
  const found = new Map<string, Map<string, Doc>>();
  for (const edge of analysis.edges) {
    const from = edge.kind === 'link' ? referrers.get(edge.from) : undefined;
    const to = edge.kind === 'link' ? targets.get(edge.to) : undefined;
    if (from === undefined || to === undefined || from.url === to.url) {
      continue;
    }
    found.set(to.url, new Map([...(found.get(to.url) ?? []), [from.url, from]]));
  }

  return new Map([...found].map(([url, docs]) => [url, [...docs.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.title.localeCompare(b.title))]));
}

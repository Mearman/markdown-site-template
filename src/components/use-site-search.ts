import { useEffect, useState } from 'react';

import { loadPagefind, searchSite } from '../lib/pagefind';
import type { SearchHit } from '../lib/pagefind';
import { preferSection, relaxedQueries } from '../lib/search-results';

/** How a search treats its query. */
export interface SiteSearchOptions {
  /* Retry with fewer words, dropping the last first, when nothing matches every word. */
  readonly relax?: boolean;
  /* The first path segment whose pages are listed first. */
  readonly section?: string | undefined;
}

/** The results of the search that last finished. */
export interface SiteSearchResults {
  readonly hits: readonly SearchHit[];
  /* The query the hits are for, which is shorter than the one asked for when it was relaxed. */
  readonly matched: string;
  /* The query that was asked for. */
  readonly query: string;
}

/** What a search is doing. */
export interface SiteSearch {
  /* The last finished search; stays in place while the next one runs. Undefined until the first finishes. */
  readonly results: SiteSearchResults | undefined;
  /* Whether the index could not be loaded, as under `next dev` before `pnpm build`. */
  readonly unavailable: boolean;
}

/** How many results are fetched to reorder when a section is preferred, so a section's pages are not cut off by the limit before they are moved forward. */
const sectionPool = 50;

/**
 * Searches each query in turn until one has results, or the last has none.
 * @param pagefind - The loaded module.
 * @param attempts - The queries to try, best first; never empty.
 * @param limit - The most results to fetch.
 * @returns The results and the query they are for, or `undefined` when a later search replaced this one.
 */
async function searchAttempts(pagefind: Readonly<Awaited<ReturnType<typeof loadPagefind>>>, attempts: readonly string[], limit: number): Promise<{ hits: readonly SearchHit[]; matched: string } | undefined> {
  const [attempt, ...rest] = attempts;
  if (attempt === undefined) {
    return undefined;
  }
  const hits = await searchSite(pagefind, attempt, limit);
  if (hits === undefined || hits.length > 0 || rest.length === 0) {
    return hits === undefined ? undefined : { hits, matched: attempt };
  }

  return searchAttempts(pagefind, rest, limit);
}

/**
 * Searches the site's Pagefind index as the query changes, ignoring a search a later one replaced.
 * @param query - What to search for; an empty query searches nothing.
 * @param limit - The most results to keep.
 * @param options - Whether to relax the query and which section to prefer.
 * @returns The latest finished results and whether the index is missing.
 */
export function useSiteSearch(query: string, limit: number, options: SiteSearchOptions = {}): SiteSearch {
  const [results, setResults] = useState<SiteSearchResults | undefined>(undefined);
  const [unavailable, setUnavailable] = useState(false);
  const { relax = false, section } = options;

  useEffect(() => {
    const term = query.trim();
    if (term === '') {
      return undefined;
    }
    let current = true;
    loadPagefind()
      .then(async (pagefind) => searchAttempts(pagefind, relax ? relaxedQueries(term) : [term], section === undefined ? limit : sectionPool))
      .then((found) => {
        if (current && found !== undefined) {
          setResults({ hits: preferSection(found.hits, section).slice(0, limit), matched: found.matched, query: term });
        }
      })
      .catch((error: unknown) => {
        setUnavailable(true);
        console.error(error);
      });

    return (): void => {
      current = false;
    };
  }, [query, limit, relax, section]);

  return { results, unavailable };
}

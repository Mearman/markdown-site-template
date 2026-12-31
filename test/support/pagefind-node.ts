import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { vi } from 'vitest';
import { z } from 'zod';

/* The part of Pagefind's browser module a test queries through, as `pagefind --site out` writes it into the built site. */
const pagefindModule = z.object({
  options: z.custom<(options: Readonly<{ basePath: string; baseUrl: string }>) => Promise<unknown>>((value) => typeof value === 'function'),
  search: z.custom<(term: string) => Promise<unknown>>((value) => typeof value === 'function'),
});

const searchResponse = z.object({
  results: z.array(z.object({ data: z.custom<() => Promise<unknown>>((value) => typeof value === 'function') })),
});

const hitData = z.object({ url: z.string() });

/* Where the browser module asks for its index files, relative to the site root. */
const basePath = '/pagefind/';

/**
 * Searches a built site's Pagefind index from Node with the browser module the site ships, so a test sees what the search field sees. The module fetches its index files by site path; while it runs, `fetch` is stubbed with a reader of the built output, and the stub is removed afterwards.
 * @param out - The built site's directory, holding `pagefind/`.
 * @param queries - The queries to run, in order.
 * @returns The site path of every result for each query, best match first.
 */
export async function searchBuiltSite(out: string, queries: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'file:///');

    return new Response(await readFile(join(out, url.pathname)));
  });
  try {
    const imported: unknown = await import(/* @vite-ignore */ pathToFileURL(join(out, basePath, 'pagefind.js')).href);
    const pagefind = pagefindModule.parse(imported);
    await pagefind.options({ basePath, baseUrl: '/' });
    const urls = await Promise.all(
      queries.map(async (query) => {
        const { results } = searchResponse.parse(await pagefind.search(query));
        const data = await Promise.all(results.map(async (result) => result.data()));

        return [query, data.map((entry) => hitData.parse(entry).url)] as const;
      }),
    );

    return new Map(urls);
  } finally {
    vi.unstubAllGlobals();
  }
}

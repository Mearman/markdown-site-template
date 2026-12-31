import { z } from 'zod';

/**
 * One search result, as the page shows it.
 */
export interface SearchHit {
  /* Where the page is: post, page, topic or tag. */
  readonly kind: string;
  /* The excerpt around the match, in the order it reads, each piece flagged when it is a match. */
  readonly excerpt: readonly ExcerptPiece[];
  readonly title: string;
  readonly url: string;
}

export interface ExcerptPiece {
  readonly match: boolean;
  readonly text: string;
}

/* What Pagefind returns for one result once its data is loaded. */
const hitData = z.object({
  excerpt: z.string(),
  meta: z.object({ kind: z.string(), title: z.string() }),
  url: z.string(),
});

const searchResponse = z.object({
  results: z.array(z.object({ data: z.custom<() => Promise<unknown>>((value) => typeof value === 'function') })),
});

/* The part of Pagefind's browser module the search field uses. */
const pagefindModule = z.object({
  debouncedSearch: z.custom<(term: string, options: Readonly<Record<string, never>>, wait: number) => Promise<unknown>>((value) => typeof value === 'function'),
});

type Pagefind = z.infer<typeof pagefindModule>;

/* How long Pagefind waits after the last keystroke before it searches. */
const debounceMilliseconds = 120;

const entities: Readonly<Record<string, string>> = { amp: '&', gt: '>', lt: '<', quot: '"' };

/**
 * Splits the excerpt Pagefind returns, plain text with the matches wrapped in `mark`, into pieces, with its character references decoded so the pieces can be rendered as text.
 * @param html - The excerpt as Pagefind writes it.
 * @returns The pieces in reading order, without empty ones.
 */
export function excerptPieces(html: string): readonly ExcerptPiece[] {
  return html
    .split(/(<mark>.*?<\/mark>)/su)
    .map((part): ExcerptPiece => {
      const match = part.startsWith('<mark>');
      const raw = match ? part.slice('<mark>'.length, -'</mark>'.length) : part;
      const text = raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, name: string) => {
        if (name.startsWith('#')) {
          const code = name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);

          return String.fromCodePoint(code);
        }

        return entities[name] ?? whole;
      });

      return { match, text };
    })
    .filter((piece) => piece.text !== '');
}

let loaded: Promise<Pagefind> | undefined;

/**
 * Loads Pagefind's browser module from the index `pagefind` writes into the built site, once.
 * @returns The module. Rejects when the site has no index, as it does under `next dev`, where `pnpm build` has not run.
 */
export async function loadPagefind(): Promise<Pagefind> {
  loaded ??= (async (): Promise<Pagefind> => {
    const url = '/pagefind/pagefind.js';
    const imported: unknown = await import(/* webpackIgnore: true */ url);

    return pagefindModule.parse(imported);
  })();

  return loaded;
}

/**
 * Searches the site's text.
 * @param pagefind - The loaded module.
 * @param query - What was typed.
 * @param limit - The most results to return.
 * @returns The best matches first, or `undefined` when a later search replaced this one before it ran.
 */
export async function searchSite(pagefind: Readonly<Pagefind>, query: string, limit: number): Promise<readonly SearchHit[] | undefined> {
  const response: unknown = await pagefind.debouncedSearch(query, {}, debounceMilliseconds);
  if (response === null) {
    return undefined;
  }
  const { results } = searchResponse.parse(response);
  const data = await Promise.all(results.slice(0, limit).map(async (result): Promise<unknown> => result.data()));

  return data.map((entry) => {
    const hit = hitData.parse(entry);

    return { excerpt: excerptPieces(hit.excerpt), kind: hit.meta.kind, title: hit.meta.title, url: hit.url };
  });
}

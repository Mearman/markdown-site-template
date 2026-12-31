import type { SearchHit } from './pagefind';

/**
 * Moves the results under a section's path to the front, keeping the order within each group, so a search that came from an address in a section lists that section's pages first. Pagefind's index has no filter for the section, but every result carries its URL.
 * @param hits - The results, best match first.
 * @param section - The first path segment to prefer, such as `posts`; nothing is moved when it is undefined.
 * @returns The reordered results.
 */
export function preferSection(hits: readonly SearchHit[], section: string | undefined): readonly SearchHit[] {
  if (section === undefined) {
    return hits;
  }
  const prefix = `/${section}/`;

  return [...hits.filter((hit) => hit.url.startsWith(prefix)), ...hits.filter((hit) => !hit.url.startsWith(prefix))];
}

/**
 * The queries to try, in order, for words that may not all match: the whole query, then the query without its last word, and so on down to its first word. Pagefind needs every word of a query to match, so a query made from a slug with a wrong or extra word finds nothing until it is shortened.
 * @param query - Words separated by whitespace.
 * @returns The whole query first, then each shorter prefix; empty for a query with no words.
 */
export function relaxedQueries(query: string): readonly string[] {
  const words = query.split(/\s+/u).filter((word) => word !== '');

  return words.map((_word, index) => words.slice(0, words.length - index).join(' '));
}

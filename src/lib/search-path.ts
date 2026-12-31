/* The mapping from an address nothing is served at to the search for it: the 404 page redirects there, and the search page reads what the redirect left. */

/** The site paths a search can be narrowed to, as the first segment of an address. */
export const searchSections = ['pages', 'posts', 'repos', 'tags', 'topics'] as const;

/** A search derived from an address: the words to search for and the section the address named, if it named one. */
export interface PathSearch {
  /* The words, lower-cased and separated by single spaces; empty when the address held none. */
  readonly query: string;
  /* The section whose pages to prefer, when the address began with one. */
  readonly section: string | undefined;
}

/**
 * Derives the search for an address. Segments are percent-decoded (an invalid encoding is kept as it was written), a leading section name is split off (a path that is only a section has no words), and of the rest the last segment holding a letter or digit supplies the words: its file extension is dropped, and everything that is not a letter or digit (hyphens, underscores, dots, plus signs) separates words. The query string and fragment are ignored.
 *
 * This function is also serialised into the 404 page's inline script, so it names nothing outside itself.
 * @param path - A site path or the path and query of a URL, such as `/posts/agent-file-cannot` or `/posts/agent-file-cannot.html?ref=x#top`.
 * @returns The derived search. The query is empty when no segment holds a word, as for `/posts/` or `/`.
 */
export function searchFromPath(path: string): PathSearch {
  const sections = ['pages', 'posts', 'repos', 'tags', 'topics'];
  const extension = /\.(?:aspx?|html?|jsp|json|markdown|md|pdf|php|txt|xml)$/iu;
  const bare = path.split('#')[0]?.split('?')[0] ?? '';
  const segments = bare
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  const first = segments[0]?.toLowerCase();
  const section = first !== undefined && sections.includes(first) ? first : undefined;
  const words = (segment: string): string =>
    segment
      .replace(extension, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .toLowerCase();
  const rest = section === undefined ? segments : segments.slice(1);
  const query = rest
    .map((segment) => words(segment))
    .filter((segment) => segment !== '' && segment !== 'index')
    .at(-1);

  return { query: query ?? '', section };
}

/**
 * The address of the search page for a search.
 * @param search - The words, and optionally the section to prefer.
 * @returns A site path, `/search/` alone when there are no words.
 */
export function searchUrl(search: PathSearch): string {
  if (search.query === '') {
    return '/search/';
  }
  const parameters = new URLSearchParams({ q: search.query });
  if (search.section !== undefined) {
    parameters.set('section', search.section);
  }

  return `/search/?${parameters.toString()}`;
}

/** How the script starts, which no page's text does, so a page carrying the script can be found. */
export const searchRedirectMarker = '(function(){var derive=';

/**
 * The inline script of the 404 page. It sends the browser to the search page for what the address says, replacing the unknown address in the history so Back does not return to it, and leaves an address inside the search page alone. It is a template around `searchFromPath`'s own source, so the page and the tests share one derivation, and builds the same address as `searchUrl`.
 */
export const searchRedirectScript = `${searchRedirectMarker}${searchFromPath.toString()};var location=window.location;if(/^\\/search(\\/|$)/.test(location.pathname)){return}var found=derive(location.pathname+location.search);var target='/search/';if(found.query!==''){target+='?q='+encodeURIComponent(found.query).replace(/%20/g,'+');if(found.section!==undefined){target+='&section='+found.section}}location.replace(target)})()`;

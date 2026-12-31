import { runInNewContext } from 'node:vm';

import { searchRedirectScript } from '../../src/lib/search-path';

/**
 * Runs the 404 page's inline script as a browser would for an address.
 * @param path - The path, with any query string or fragment, the browser asked for.
 * @param script - The script to run, the source's by default; a test of a built page passes the one that page carries.
 * @returns The address the script replaced it with, or `undefined` when the script left the address alone.
 */
export function redirectScriptTarget(path: string, script: string = searchRedirectScript): string | undefined {
  const url = new URL(path, 'https://example.com');
  let target: string | undefined;
  const location = {
    pathname: url.pathname,
    replace: (next: string): void => {
      target = next;
    },
    search: url.search,
  };
  runInNewContext(script, { window: { location } });

  return target;
}

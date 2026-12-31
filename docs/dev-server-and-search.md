# Dev server, build and search

The dev server needs no network access and no GitHub token. A build does need network access. `pnpm build` fetches the titles of linked pages it has no title for. It also asks GitHub whether each named repository or gist is public, anonymously when it finds no token (see [Checks](checks.md)).

The dev server prints `Ready` once it is listening and serves the site at http://localhost:3000, Next.js's default port. Use the printed address; `pnpm next dev --webpack --port <n>` picks another. When the content has an error, it reports the same error for every request until a file changes, without loading the site again for each one.

The dev server is memory hungry, so leave it several gigabytes free. It compiles each route on its first request, so the first load of each page takes a while, longer on a busy machine. The page appears when compilation finishes. The graph at `/graph/` takes the longest of any route, and the dev log prints nothing while it compiles. That is because the dev server lays out and routes the graph on that first request when nothing is cached (see `pnpm route:graph` in [The site graph](graph.md)).

`pnpm build` writes the static site to `out/` and then has Pagefind index its text into `out/pagefind/`, which is what the search field queries. Under `next dev` there is no index, so the field says so until `pnpm build` has run. The webpack bundler is required because the styling uses vanilla-extract.

## Search and the 404 page

The search page at `/search/` runs the same query as the header field and lists more results, each with its kind, excerpt and address. It reads the query from `?q=`, so you can link a result page, and submitting the form replaces the address in place. Below the header field's results, a link opens the same search there. When no page has every word of a query, the page drops the last word and tries again until something matches, and says which words matched.

The page `out/404.html` that GitHub Pages serves for an address nothing is at redirects the browser to the search page, replacing the address in the history. It derives the query from the path in `searchFromPath` in `src/lib/search-path.ts`, and the page's inline script embeds the same function.

A leading `pages`, `posts`, `repos`, `tags` or `topics` segment is not a search word: it is passed as `section`, and the search page lists that section's results first, since the index has no filter for it. Of the rest, the last segment that holds a letter or digit supplies the words. The page decodes valid percent-encoding and drops a known file extension. Every other run of characters that is not a letter or digit is a space. A path with no words, or only a section, goes to `/search/` plainly. Without scripts the 404 page still reads as a message with a link to the search page and a form that submits to it. Every address that has a page, redirects and not-written-yet pages included, is served that page and never reaches `out/404.html`.

# Checks

Run one test file with `pnpm vitest run --project unit test/<name>.unit.test.ts`. `pnpm check:binary` fails on a tracked binary file, because the repository holds text only.

`pnpm check:screen` screens posts, pages, topics, repository notes, `data/`, attachments and code for secrets, private network details, local paths and session identifiers. Pass `--staged` for staged git blobs, `--commit-msg` for a commit message file or `--range` for a commit range. On `published: true` and `published: unlisted` documents, it also rejects raw drafting markers (`Sensitive:`, `(omit the figures)`, `with the project removed`), while unpublished drafts may keep them. During `pnpm test:built`, `test/built/content-screen.integration.test.ts` screens every HTML and JSON file in `out/`.

`pnpm build` and `pnpm fetch:data` both ask Turborepo for the external titles and a fresh repository visibility check. Both commands need network access. The dev server, `pnpm route:graph` and `pnpm test` fetch nothing and need neither network access nor a token.

- An external page that published content links to is labelled on the graph with `title-short` or `title` from `data/references.json` (or a published footnote). Failing that it gets the title `pnpm titles` fetched into `node_modules/.cache/site-data/`, which is not committed, and failing that its URL.
- Set `title` (or `title-short` when the graph label should differ from the citation title) in `data/references.json` where a fetched title is wrong or cannot be fetched (a PDF, or a site that refuses automated requests). `pnpm titles` fetches only pages with neither yet.
- `pnpm visibility` asks GitHub whether every repository and `gist.github.com` link that published content names is public. It fails, naming the file and target, when one is private, missing or unverified. Both `.husky/pre-push` and CI run the `visibility` Turborepo task with caching disabled.
- `pnpm visibility` takes a token from `GH_TOKEN` or `GITHUB_TOKEN`, else from a signed-in `gh` CLI. Without one it asks anonymously, which GitHub rate-limits per address.
- `pnpm check:urls` checks that every published post and page URL, `slug` filename override and `redirectFrom` entry from the git baseline stays reachable in the working tree, directly or through a redirect. On a feature branch it compares against the merge base with `origin/main` (or `main`). Directly on the default branch it compares against both `HEAD` and `HEAD^1`, catching uncommitted deletions and direct commits. Set `PUBLISHED_URLS_BASE` to override the baseline commit; CI passes the pull request, merge group or push base commit. `pnpm test:built` checks the same baseline URLs, plus the current tree's, in the built HTML under `out/`.
- A Google Photos share link goes in as `![alt text](https://photos.app.goo.gl/...)` and the build reads the picture and its size from the shared page, failing for a link that is not shared.

`pnpm check:prose` (and `pnpm eslint`) checks the slug and title of every post and page, and the description of every page that has one, against the deterministic rules in `src/lib/quality/check.ts`, which cites the source of each. Each rule is an ESLint rule named `quality/<rule>`, wired in `eslint-rules/quality/`, and each failure names the evidence and what to change. The slug:

- the whole address fits in 78 characters so it does not wrap (Nielsen Norman Group, [URL as UI](https://www.nngroup.com/articles/url-as-ui/), [snapshot](https://web.archive.org/web/20261127115825/https://www.nngroup.com/articles/url-as-ui/));
- it is made of the title's own words (Google Search Central, [URL structure](https://developers.google.com/search/docs/crawling-indexing/url-structure), [snapshot](https://web.archive.org/web/20261209163410/https://developers.google.com/search/docs/crawling-indexing/url-structure));
- it carries at least two content words and at least half of those in the head of the title (the part before the first colon);
- it does not end on a function word, repeat a word twice in a row, carry a date or name the kind of page.

The title:

- its head fits the 60 characters a search result shows (Google Search Central, [title links](https://developers.google.com/search/docs/appearance/title-link), [snapshot](https://web.archive.org/web/20261211205543/https://developers.google.com/search/docs/appearance/title-link); Nielsen Norman Group, [microcontent](https://www.nngroup.com/articles/microcontent-how-to-write-headlines-page-titles-and-subject-lines/), [snapshot](https://web.archive.org/web/20261118200037/https://www.nngroup.com/articles/microcontent-how-to-write-headlines-page-titles-and-subject-lines/)) and the whole fits the pinned title in two lines on a phone 375 pixels wide. No title is ever clamped or cut with an ellipsis on the site, so a longer one would pin a taller block: keep the claim in the title and move the rest into the description. The check wraps the title as Chromium does, with the glyph widths and letter-pair spacing of the site's typeface in `node_modules/.cache/site-data/pinned-title-font.json`, which `pnpm generate:font` (and `pnpm install` through `prepare`) generates from the installed `@fontsource/ubuntu` files; the size and width it measures at are in `src/lib/pinned-title.ts`, and a unit test holds its line counts to a recording of Chromium's own layout;
- it has at least two content words;
- it does not open on a vague phrase such as "Thoughts on" (Nielsen Norman Group, [first 2 words](https://www.nngroup.com/articles/first-2-words-a-signal-for-scanning/), [snapshot](https://web.archive.org/web/20261215180107/https://www.nngroup.com/articles/first-2-words-a-signal-for-scanning/));
- it is not a bare topic label with no verb, linking word, number or subtitle (Nielsen Norman Group, [headings are pick-up lines](https://www.nngroup.com/articles/headings-pickup-lines/), [snapshot](https://web.archive.org/web/20261121185414/https://www.nngroup.com/articles/headings-pickup-lines/));
- it is in sentence case and not in capitals, ends on a word or a question mark, has no word twice in a row, and is the body's opening `# ` heading.

The description, on every page that has one (topics and repository notes included), is shown as the subtitle, so it does not repeat the title: it does not hold the whole title or its head (when that is three words or more), does not copy four of the title's words in a row, and says something the title does not.

Two more rules cover link previews: `quality/description-length` warns about a description over 160 characters without failing, and `quality/card-artwork-shape` rejects `image` artwork that is not 16:9.

`pnpm propose:slugs` prints, for each post and page, a slug the rules accept for its title.

`pnpm test` runs the unit tests and ends with every test file passing. `pnpm test:built` builds the site and then tests the output in `out/`, so it is the slow one.

## Screening and commit hooks

Every `pnpm check:screen` run (including CI and offline checkouts) checks client and host names from `sensitive/sensitive.json`. Passing `--live` also checks private repositories visible to the signed-in GitHub account, cached in mode `0600` for 24 hours under `$XDG_CACHE_HOME/blog-screen/private-repos.json` (else `~/.cache`). It blocks client and host names and full repository names. Plain host aliases match case-sensitively and with stricter neighbours so terms such as chip names pass, while distinctive host names match case-insensitively. A bare repository name can be an ordinary word, so it contributes only to an advisory count. The check keeps the names in memory and omits them from diagnostics.

The names are committed, so the check needs no files outside the checkout. Keep the repository private if the list is sensitive. Add a client or host to the list when it appears. The file has a directory of its own so that it can be a private git submodule: see [Keeping the lists private](#keeping-the-lists-private). An `allow` entry exempts a term, and an entry of several words exempts only that phrase. `BLOG_SCREEN_CONFIG` names another settings file, which the hook tests use. `BLOG_SCREEN_REFRESH=1` forces the private repository cache to rebuild. If a source is unavailable the hook stops. A machine that cannot reach GitHub can set `BLOG_SCREEN_ALLOW_MISSING=1` only when the `gh` command is absent, to skip the live repository lookup while retaining static, client and host checks.

### Keeping the lists private

`sensitive/` holds only `sensitive.json`, so it can be replaced by a private repository that holds the same file:

```sh
git rm -r sensitive
git submodule add <private repository URL> sensitive
```

CI then has to check the submodule out with a credential that can read it, such as a read-only deploy key passed to `actions/checkout` as `ssh-key` with `submodules: true`, and every new worktree needs `git submodule update --init`. A checkout without the file fails the screen rather than passing it.

Commit messages must follow conventional commits and pass `pnpm check:screen --commit-msg`. Before a commit succeeds, the hook rejects binary files, runs `pnpm check:screen --staged` and fixes staged TypeScript and JSON with ESLint, which also lints the staged [prose](prose-checks.md). It validates staged titles, slugs and prose and screens the resulting Markdown with `pnpm check:screen --live --staged`. On push, the hook screens every commit and message in the pushed range with `pnpm check:screen --live --range <range>`. It also runs the same checks as Pages in a throwaway worktree, including `pnpm test:inputs` and the full build and exported-site tests.

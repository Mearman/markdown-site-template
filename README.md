# Markdown Site Template

> A template for a personal site: posts and pages written as markdown that reads the same on github.com and builds into a static Next.js site.

It gives you posts, pages and topics, citations, maths, charts and diagrams, full-text search, a graph of how pages link to each other, social cards, an installable app and checks that stop secrets and unfinished drafts from being published.

## Start your own site

1. Select **Use this template** on github.com.
2. Edit [`src/site.config.ts`](src/site.config.ts): your name, the address of the site, your GitHub accounts and the repository name.
3. In the repository settings, set **Pages** to deploy from **GitHub Actions**.
4. Replace the sample files in `posts/`, `pages/` and `topics/` with your own. A published address normally has to stay reachable; the samples are listed in `retiredUrls` so that you can delete them.
5. Push to `main`.

The site must be served from the root of its origin: a `<user>.github.io` repository, or any repository with a custom domain set in the Pages settings. A project address such as `<user>.github.io/<repo>/` does not work.

## Prerequisites

Node.js 24 or later, pnpm at the version in the `packageManager` field of `package.json`, and the `gh` CLI signed in to GitHub if you will commit.

## Install and run

```sh
pnpm install
pnpm next dev --webpack
```

The site is then at http://localhost:3000. [Dev server, build and search](docs/dev-server-and-search.md) covers the build.

## Writing

Read [Writing content](docs/writing-content.md). The rules that always apply:

- Posts are `posts/YYYY-MM-DD-slug.md`. Evergreen pages go under `pages/`, topics under `topics/` and repository notes under `repos/owner/name.md`.
- Everything is unpublished until its front matter says `published: true` or `published: unlisted`.
- Every external link carries a dated entry, in `data/references.json` or a footnote.

## Private content

If your repository is private, the source stays private and only the built site is public. The git hooks and checks screen for secrets. Add names that must never be published to `sensitive/sensitive.json`, which is itself part of the repository, so keep the repository private if the list is sensitive.

## Checks

```sh
pnpm check   # everything the pre-push hook and CI run, including the build and its tests
pnpm build   # the site only, written to out/
```

`pnpm check` runs through Turborepo, so a task whose inputs are unchanged is replayed. To run one part, use `pnpm turbo run <task>` with `lint`, `typecheck`, `test`, `test:inputs`, `check:prose`, `check:screen` or `check:urls`, or `pnpm test:built`.

See [Checks](docs/checks.md), [Prose checks](docs/prose-checks.md), [Task caching](docs/task-caching.md) and [The site graph](docs/graph.md).

## Licence

[MIT](LICENSE). The typeface and packages the site depends on keep their own licences.

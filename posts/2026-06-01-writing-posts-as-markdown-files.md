---
title: Writing posts as markdown files
description: A sample post showing what a markdown file turns into.
published: true
tags: [writing, writing/markdown]
---

# Writing posts as markdown files

Each post is one markdown file named after its date. It reads the same on github.com and on the built site, because links between files are ordinary relative links, such as this one to the [page about this site](../pages/how-this-sample-site-works.md).

## Citations

The built site is a static export.[^staticexports] The source is described once in `data/references.json` and cited by its identifier.

## Maths

Inline maths such as $e^{i\pi} + 1 = 0$ is written as TeX between dollar signs.

## Diagrams

A Mermaid flowchart is drawn at build time.

```mermaid
flowchart LR
  accTitle: From file to page
  A[Markdown file] --> B[Build]
  B --> C[Web page]
```

![A page made from a file](../public/graphics/file-to-page.svg)

## Update, 1 July 2026

A later post covers [publishing drafts](2026-07-01-publishing-drafts-when-ready.md).

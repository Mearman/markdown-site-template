import type { NodeKind } from './graph-kinds';

/* Pure and free of Node and React imports, so the tests and the drawing read one mapping. */

/** What each node's accessible name and hover title call its kind. */
export const KIND_NAMES = {
  external: 'External page',
  ghost: 'Not written yet',
  page: 'Page',
  post: 'Post',
  repo: 'Repository',
  tag: 'Tag',
  topic: 'Topic',
} as const satisfies Record<NodeKind, string>;

/* Pure and free of Node imports, so the client-side viewer can use it. */

/** Every kind of node the graph draws. The records that give each kind its body, colour and name are typed over it, so a kind added here without them is a type error, and the tests check each kind in turn. */
export const NODE_KINDS = ['post', 'page', 'topic', 'tag', 'repo', 'external', 'ghost'] as const;

export type NodeKind = (typeof NODE_KINDS)[number];

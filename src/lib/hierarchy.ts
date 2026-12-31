/* Tags and topics nest by slash-separated slug paths: `ai/ml/transformers` also counts under `ai/ml` and `ai`. */

const segment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface TreeNode {
  readonly children: readonly TreeNode[];
  /* True when no document or definition names this path, so it exists only because a descendant does. */
  readonly implicit: boolean;
  readonly path: string;
}

/**
 * Whether a string is a valid hierarchical slug: one or more slug segments joined by `/`.
 * @param path - The candidate slug path.
 * @returns True when every segment is a lower-case slug.
 */
export function isValidPath(path: string): boolean {
  return path.split('/').every((part) => segment.test(part));
}

/**
 * The parent of a path.
 * @param path - A valid slug path.
 * @returns The path without its last segment, or `undefined` for a top-level path.
 */
export function parentOf(path: string): string | undefined {
  const cut = path.lastIndexOf('/');

  return cut === -1 ? undefined : path.slice(0, cut);
}

/**
 * Every ancestor of a path, nearest last.
 * @param path - A valid slug path.
 * @returns For `a/b/c`, `['a', 'a/b']`.
 */
export function ancestorsOf(path: string): readonly string[] {
  const parts = path.split('/');

  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * A path together with its ancestors, which is every listing a document carrying the path belongs to.
 * @param path - A valid slug path.
 * @returns The ancestors followed by the path itself.
 */
export function withAncestors(path: string): readonly string[] {
  return [...ancestorsOf(path), path];
}

/**
 * Builds the forest of every defined path and its implicit ancestors.
 * @param defined - Paths that are named by a definition or a document.
 * @returns Root nodes, each level sorted by path, with ancestors that nothing names marked implicit.
 */
export function buildTree(defined: Readonly<Iterable<string>>): readonly TreeNode[] {
  const named = new Set(defined);
  const all = new Set<string>();
  for (const path of named) {
    for (const each of withAncestors(path)) {
      all.add(each);
    }
  }
  function childrenOf(parent: string | undefined): TreeNode[] {
    return [...all]
      .filter((path) => parentOf(path) === parent)
      .sort()
      .map((path) => ({ children: childrenOf(path), implicit: !named.has(path), path }));
  }

  return childrenOf(undefined);
}

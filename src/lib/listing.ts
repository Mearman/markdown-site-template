import { withAncestors } from './hierarchy';
import type { Doc } from './model';

/**
 * Groups documents under every path they carry and every ancestor of it, so a post filed under `ai/ml/transformers` also appears under `ai/ml` and `ai`.
 * @param docs - The documents to group.
 * @param pick - Selects the tag or topic paths a document carries.
 * @returns Each path, including implicit ancestors, mapped to its documents in input order.
 */
export function collectByPath(docs: readonly Doc[], pick: (doc: Doc) => readonly string[]): ReadonlyMap<string, readonly Doc[]> {
  const out = new Map<string, Doc[]>();
  for (const doc of docs) {
    for (const path of new Set(pick(doc).flatMap((p) => withAncestors(p)))) {
      out.set(path, [...(out.get(path) ?? []), doc]);
    }
  }

  return out;
}

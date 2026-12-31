/** A name within this fraction of its own length in edits is read as a typo of the existing name, so longer names tolerate proportionally more. */
export const typoDistanceRatio = 0.25;

/**
 * The most edits a name of the given length may be from an existing one and still read as a typo of it.
 * @param length - The length of the missing name.
 * @returns The inclusive edit-distance threshold; a name too short to carry a typo gets zero.
 */
export function maxTypoDistance(length: number): number {
  return Math.floor(length * typoDistanceRatio);
}

/**
 * The Levenshtein distance between two strings: the fewest single-character insertions, deletions and substitutions that turn one into the other.
 * @param a - The first string.
 * @param b - The second string.
 * @returns The distance.
 */
export function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(substitution, (previous[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1));
    }
    previous = row;
  }

  return previous[b.length] ?? 0;
}

/**
 * The existing name a missing name is most likely a typo of.
 * @param missing - The name nothing exists for.
 * @param existing - The names that do exist, in the same namespace.
 * @returns The closest existing name within {@link maxTypoDistance} of the missing one, the alphabetically first on a tie, or `undefined` when none is close enough or the only match is the name itself.
 */
export function nearestSlug(missing: string, existing: readonly string[]): string | undefined {
  const limit = maxTypoDistance(missing.length);
  let best: { readonly distance: number; readonly slug: string } | undefined;
  for (const slug of [...existing].sort()) {
    const distance = editDistance(missing, slug);
    if (distance > 0 && distance <= limit && (best === undefined || distance < best.distance)) {
      best = { distance, slug };
    }
  }

  return best?.slug;
}

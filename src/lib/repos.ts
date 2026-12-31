/**
 * The repositories a page's prose does not already link to, which are the ones its header has to show.
 * @param body - The page's markdown body.
 * @param repos - The `owner/name` slugs from its front matter.
 * @param extraUrls - Additional URLs resolved from bibliography citations in the body.
 * @returns The slugs with no GitHub link in the body or its cited bibliography entries, in front matter order. Slugs compare case-insensitively, as GitHub does.
 */
export function reposOutsideProse(body: string, repos: readonly string[], extraUrls: readonly string[] = []): readonly string[] {
  const haystack = [body, ...extraUrls].join('\n');
  const linked = new Set([...haystack.matchAll(/github\.com\/([A-Za-z0-9][\w-]*\/[\w.-]+)/gi)].map((m) => m[1]?.toLowerCase().replace(/\.git$/, '')));

  return repos.filter((repo) => !linked.has(repo.toLowerCase()));
}

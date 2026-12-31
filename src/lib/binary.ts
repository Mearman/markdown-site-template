/* Binary blobs never belong in this repository: every asset is text (SVG, CSV, JSON) so a diff can be read, a change reviewed and the history kept small. Pure parsing of git's own output, so each mode of the check is testable without a repository. */

/* Extensions that are binary whatever a particular file's bytes happen to be. */
const binaryExtension = /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|ico|icns|heic|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|mp[34]|m4[av]|mov|avi|mkv|webm|wav|flac|ogg|woff2?|ttf|otf|eot|psd|ai|sketch|fig|sqlite3?|db|bin|exe|dll|dylib|so|a|o|node|wasm|class|pyc)$/i;

export interface BinaryProblem {
  readonly path: string;
  readonly reason: string;
}

/**
 * The files `git diff --numstat` reports as binary, which it marks with `-` for both counts.
 * @param numstat - The output of `git diff --numstat` or `git diff --cached --numstat`.
 * @returns The paths of the binary files.
 */
export function binaryPathsFromNumstat(numstat: string): readonly string[] {
  return numstat
    .split('\n')
    .map((line) => /^-\t-\t(.+)$/.exec(line)?.[1])
    .filter((path): path is string => path !== undefined);
}

/**
 * The files `git ls-files --eol` reports as binary in the index, shown as `i/-text`.
 * @param eol - The output of `git ls-files --eol`.
 * @returns The paths of the binary files, empty files excluded.
 */
export function binaryPathsFromEol(eol: string): readonly string[] {
  return eol
    .split('\n')
    .map((line) => /^i\/-text\s+w\/\S+\s+attr\/\S*\s*\t(.+)$/.exec(line)?.[1])
    .filter((path): path is string => path !== undefined);
}

/**
 * Turns a set of changed or tracked paths into problems: any path git calls binary, and any path whose extension is binary.
 * @param paths - Every path being checked.
 * @param binary - The paths git reports as binary among them.
 * @returns One problem per offending path, in path order.
 */
export function binaryProblems(paths: readonly string[], binary: readonly string[]): readonly BinaryProblem[] {
  const flagged = new Set(binary);

  return [...new Set(paths)]
    .sort((a, b) => a.localeCompare(b))
    .flatMap((path) => {
      if (flagged.has(path)) {
        return [{ path, reason: 'git treats this file as binary' }];
      }
      if (binaryExtension.test(path)) {
        return [{ path, reason: 'its extension is a binary format' }];
      }

      return [];
    });
}

/**
 * Renders the problems for a terminal, with the one fix that is always available.
 * @param problems - The offending files.
 * @returns A multi-line message, empty when there are no problems.
 */
export function formatBinaryProblems(problems: readonly BinaryProblem[]): string {
  if (problems.length === 0) {
    return '';
  }

  return [`${String(problems.length)} binary file(s) are not allowed in this repository:`, ...problems.map((problem) => `  ${problem.path}: ${problem.reason}`), 'Keep assets as text (SVG, CSV, JSON, a mermaid block), or host the file elsewhere and link it.'].join('\n');
}

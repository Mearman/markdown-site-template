/** Turborepo's own tokens in an `inputs` list: `$TURBO_DEFAULT$` and `$TURBO_EXTEND$` are not globs, and `$TURBO_ROOT$/` is the repository root, which is where a single-package repository's globs are already rooted. */
const rootToken = '$TURBO_ROOT$/';

function escapeLiteral(character: string): string {
  return character.replace(/[$()*+.?[\\\]^{|}]/gu, '\\$&');
}

/** Index of the brace that closes the one opened at `open`, or -1. */
function closingBrace(glob: string, open: number): number {
  let depth = 0;
  for (let index = open; index < glob.length; index += 1) {
    if (glob[index] === '{') {
      depth += 1;
    } else if (glob[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

/** Splits a brace body at its top-level commas. */
function alternatives(body: string): readonly string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    if (body[index] === '{') {
      depth += 1;
    } else if (body[index] === '}') {
      depth -= 1;
    } else if (body[index] === ',' && depth === 0) {
      parts.push(body.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(body.slice(start));

  return parts;
}

/** The regular-expression source for a glob: `*` and `?` stay inside one path segment, `**` crosses segments, `{a,b}` is an alternation and `[abc]` or `[!abc]` a character class. */
function source(glob: string): string {
  let result = '';
  let index = 0;
  while (index < glob.length) {
    const character = glob.charAt(index);
    if (character === '*' && glob[index + 1] === '*') {
      if (glob[index + 2] === '/') {
        result += '(?:.*/)?';
        index += '**/'.length;
      } else {
        result += '.*';
        index += 2;
      }
    } else if (character === '*') {
      result += '[^/]*';
      index += 1;
    } else if (character === '?') {
      result += '[^/]';
      index += 1;
    } else if (character === '{' && closingBrace(glob, index) !== -1) {
      const close = closingBrace(glob, index);
      result += `(?:${alternatives(glob.slice(index + 1, close)).map(source).join('|')})`;
      index = close + 1;
    } else if (character === '[' && glob.slice(index + 2).includes(']')) {
      const close = glob.indexOf(']', index + 2);
      const body = glob.slice(index + 1, close);
      result += `[${body.startsWith('!') ? '^' : ''}${body.replace(/^[!^]/u, '').replace(/[\\\]^]/gu, '\\$&')}]`;
      index = close + 1;
    } else {
      result += escapeLiteral(character);
      index += 1;
    }
  }

  return result;
}

/** Whether an `inputs` entry is a glob to check: a negation or a `$TURBO_DEFAULT$` or `$TURBO_EXTEND$` token is not. */
export function isCheckableGlob(entry: string): boolean {
  return !entry.startsWith('!') && entry !== '$TURBO_DEFAULT$' && entry !== '$TURBO_EXTEND$';
}

/** The tracked paths (repository-relative, forward slashes) an `inputs` glob matches. A glob with no wildcard also matches everything under it, so a directory name counts as its files. */
export function matchingPaths(glob: string, paths: readonly string[]): readonly string[] {
  const relative = glob.startsWith(rootToken) ? glob.slice(rootToken.length) : glob;
  const pattern = new RegExp(`^${source(relative.replace(/^\.\//u, ''))}(?:/.*)?$`, 'u');

  return paths.filter((path) => pattern.test(path));
}

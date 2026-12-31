import type { SourceFile } from './project';

/** A single command line split into the commands it chains with `&&`, `||`, `;` and `|`, each as its words. Quoting is not interpreted: it is enough to find a leading `pnpm` or tool name. */
export function commandsOf(line: string): readonly (readonly string[])[] {
  return line
    .split(/&&|\|\||;|\|/u)
    .map((part) => part.trim().split(/\s+/u).filter((word) => word !== ''))
    .filter((words) => words.length > 0);
}

/** The script a `pnpm <script>` or `pnpm run <script>` (or `npm run <script>`) command names, or undefined when it is some other command. A name that is not a key of `scripts` (`install`, `exec`, `turbo`) names no script. */
export function scriptCalled(words: readonly string[], scripts: ReadonlyMap<string, string>): string | undefined {
  const [tool, first, second] = words;
  if (tool !== 'pnpm' && tool !== 'npm') {
    return undefined;
  }
  const name = first === 'run' ? second : first;
  const explicit = first === 'run';
  if (name === undefined || (tool === 'npm' && !explicit)) {
    return undefined;
  }

  return scripts.has(name) ? name : undefined;
}

/** Every command of a script, with each `pnpm <script>` it calls replaced by that script's own commands. */
export function expandScript(name: string, scripts: ReadonlyMap<string, string>, seen: ReadonlySet<string> = new Set()): readonly (readonly string[])[] {
  const body = scripts.get(name);
  if (body === undefined || seen.has(name)) {
    return [];
  }

  return commandsOf(body).flatMap((words) => {
    const called = scriptCalled(words, scripts);

    return called === undefined ? [words] : expandScript(called, scripts, new Set([...seen, name]));
  });
}

const emitters = new Set(['esbuild', 'pagefind', 'rollup', 'tsdown', 'tsup', 'webpack']);
const fileCommands = new Set(['cp', 'mkdir', 'mv', 'tee', 'touch']);
const launchers = new Set(['dlx', 'exec', 'npx']);

/** The words of a command without its launcher: leading `NAME=value` words, and a `pnpm exec`, `pnpm dlx`, `npm exec` or `npx` prefix. */
function withoutLauncher(words: readonly string[]): readonly string[] {
  const rest = words.slice(words.findIndex((word) => !/^\w+=/u.test(word)));
  const [tool, second] = rest;
  if ((tool === 'pnpm' || tool === 'npm') && second !== undefined && launchers.has(second)) {
    return rest.slice(2);
  }

  return tool === 'npx' ? rest.slice(1) : rest;
}

/** Whether a command redirects its output into a file: `>` or `>>` (optionally after a descriptor number) followed by a target other than `/dev/null` or another descriptor. */
function redirectsToFile(words: readonly string[]): boolean {
  return words.some((word, index) => {
    const bare = /^\d?>>?$/u.test(word);
    const attached = /^\d?>>?(?<target>[^&>].*)$/u.exec(word)?.groups?.target;
    const target = bare ? words[index + 1] : attached;

    return target !== undefined && target !== '/dev/null' && !target.startsWith('&');
  });
}

/** Whether one command writes files, by its words alone: a bundler or generator (`next build`, `vite build`, `esbuild`, `pagefind`, `rollup`, `tsdown`, `tsup`, `webpack`), `tsc` without `--noEmit`, a shell file command (`cp`, `mkdir`, `mv`, `tee`, `touch`) or a redirection into a file other than `/dev/null`. A `pnpm exec`, `pnpm dlx` or `npx` prefix and leading `NAME=value` words are skipped. A program that writes from inside its own code (a `jiti script.ts`) is not seen. */
export function writesFiles(words: readonly string[]): boolean {
  const [tool, subcommand] = withoutLauncher(words);
  if ((tool === 'next' || tool === 'vite') && subcommand === 'build') {
    return true;
  }
  if (tool === 'tsc') {
    return !words.includes('--noEmit');
  }

  return (tool !== undefined && (emitters.has(tool) || fileCommands.has(tool))) || redirectsToFile(words);
}

/** One `run:` value of a workflow or one line of a hook, with where it is. */
export interface CommandLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function joinContinuations(lines: readonly string[], firstLine: number, file: string): readonly CommandLine[] {
  const joined: CommandLine[] = [];
  let pending = '';
  let pendingLine = firstLine;
  lines.forEach((raw, index) => {
    const trimmed = raw.trim();
    if (pending === '') {
      pendingLine = firstLine + index;
    }
    if (trimmed.endsWith('\\')) {
      pending += `${trimmed.slice(0, -1).trimEnd()} `;

      return;
    }
    const text = `${pending}${trimmed}`;
    pending = '';
    if (text !== '' && !text.startsWith('#')) {
      joined.push({ file, line: pendingLine, text });
    }
  });

  return joined;
}

/** The command lines of a husky hook (every line that is not a comment) or of a workflow (the lines of each `run:` value, whether plain, quoted or a `|` or `>` block scalar). */
export function commandLines(file: SourceFile): readonly CommandLine[] {
  const lines = file.text.split('\n');
  if (!/\.ya?ml$/u.test(file.path)) {
    return joinContinuations(lines, 1, file.path);
  }
  const found: CommandLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(?<indent>\s*)(?:-\s+)?run:\s*(?<value>.*)$/u.exec(lines[index] ?? '');
    if (match?.groups === undefined) {
      continue;
    }
    const indent = (match.groups.indent ?? '').length;
    const value = (match.groups.value ?? '').trim();
    if (/^[>|][+-]?\d*$/u.test(value)) {
      const block: string[] = [];
      let next = index + 1;
      while (next < lines.length && ((lines[next] ?? '').trim() === '' || indentOf(lines[next] ?? '') > indent)) {
        block.push(lines[next] ?? '');
        next += 1;
      }
      found.push(...joinContinuations(block, index + 2, file.path));
      index = next - 1;
    } else {
      found.push(...joinContinuations([value.replace(/^(['"])(.*)\1$/u, '$2')], index + 1, file.path));
    }
  }

  return found;
}

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The paths git tracks under `root`, relative to it, from the index. A directory that is not a git work tree throws: the rules that need the list must not pass silently without it. */
export function trackedPaths(root: string): readonly string[] {
  const environment = { ...process.env };
  for (const name of Object.keys(environment)) {
    if (name.startsWith('GIT_')) {
      Reflect.deleteProperty(environment, name);
    }
  }
  const run = spawnSync('git', ['ls-files', '-z', '--cached', '--recurse-submodules'], { cwd: root, encoding: 'utf8', env: environment, maxBuffer: 268_435_456 });
  if (run.status !== 0) {
    throw new Error(`git ls-files failed in ${root}: ${run.stderr}`);
  }

  return run.stdout.split('\0').filter((path) => path !== '');
}

/** The `scripts` of the package.json beside a turbo.json, by name. Throws when the file is missing or its `scripts` is not an object of strings. */
export function packageScripts(root: string): ReadonlyMap<string, string> {
  const parsed: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !('scripts' in parsed) || typeof parsed.scripts !== 'object' || parsed.scripts === null) {
    throw new Error(`${join(root, 'package.json')} has no scripts object`);
  }
  const scripts = new Map<string, string>();
  for (const [name, body] of Object.entries(parsed.scripts)) {
    if (typeof body !== 'string') {
      throw new Error(`${join(root, 'package.json')}: script ${name} is not a string`);
    }
    scripts.set(name, body);
  }

  return scripts;
}

/** A file's lines, with the path it came from. */
export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

/** The husky hooks (`.husky/<name>`, not the generated `.husky/_`) and the workflow files (`.github/workflows/*.yml` and `*.yaml`) under `root`. */
export function hookAndWorkflowFiles(root: string): readonly SourceFile[] {
  const read = (directory: string, accept: (name: string) => boolean): readonly SourceFile[] => {
    const absolute = join(root, directory);
    if (!existsSync(absolute)) {
      return [];
    }

    return readdirSync(absolute, { withFileTypes: true })
      .filter((entry) => entry.isFile() && accept(entry.name))
      .map((entry) => ({ path: `${directory}/${entry.name}`, text: readFileSync(join(absolute, entry.name), 'utf8') }));
  };

  return [...read('.husky', (name) => !name.startsWith('_')), ...read('.github/workflows', (name) => /\.ya?ml$/u.test(name))];
}

/** The directory a turbo.json sits in, which is the root the rules resolve package.json, hooks and workflows against. */
export function rootOf(turboJsonPath: string): string {
  return dirname(turboJsonPath);
}

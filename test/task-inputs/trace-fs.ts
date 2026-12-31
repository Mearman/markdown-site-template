import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* A preload (`node --import`) that appends, to the file named by TRACE_FS_LOG, the absolute path under TRACE_FS_ROOT of every file the process opens for reading through the `fs` module, once per path. It runs in every process and worker thread the traced command starts, because NODE_OPTIONS carries it. The task-inputs test compares that list with the files Turborepo hashes. A directory listing, a `stat` and an existence test are not recorded: a program that walks the whole tree to find its content (the loader in `src/lib/load.ts` does) would otherwise report every file it passed over, none of whose content it used. It sees only what goes through `fs`, not Node's own loading of an imported module, and it is written in erasable TypeScript only because Node strips the types itself. */

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error(`trace-fs: ${name} must be set`);
  }

  return value;
}

const log = required('TRACE_FS_LOG');
const root = required('TRACE_FS_ROOT');
const append = fs.appendFileSync.bind(fs);
const seen = new Set<string>();

function note(target: unknown): void {
  const path = target instanceof URL ? fileURLToPath(target) : typeof target === 'string' ? target : target instanceof Uint8Array ? Buffer.from(target).toString() : undefined;
  if (path === undefined) {
    return;
  }
  const absolute = resolve(path);
  if (absolute.startsWith(`${root}/`) && !seen.has(absolute)) {
    seen.add(absolute);
    append(log, `${absolute}\n`);
  }
}

function wrap(owner: object, name: string): void {
  const original: unknown = Reflect.get(owner, name);
  if (typeof original !== 'function') {
    return;
  }
  const traced = function traced(this: unknown, ...args: readonly unknown[]): unknown {
    note(args[0]);

    return Reflect.apply(original, this, args);
  };
  Object.defineProperty(owner, name, { configurable: true, value: traced, writable: true });
}

for (const name of ['createReadStream', 'open', 'openSync', 'readFile', 'readFileSync']) {
  wrap(fs, name);
}
for (const name of ['open', 'readFile']) {
  wrap(fs.promises, name);
}
syncBuiltinESMExports();

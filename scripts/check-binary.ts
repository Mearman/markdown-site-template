import { spawnSync } from 'node:child_process';

import { binaryPathsFromEol, binaryPathsFromNumstat, binaryProblems, formatBinaryProblems } from '../src/lib/binary';

/* A listing of every tracked file is far larger than the default pipe buffer. */
const maxOutputBytes = 268_435_456;

function git(...args: readonly string[]): string {
  const result = spawnSync('git', args, { encoding: 'utf8', maxBuffer: maxOutputBytes });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  }

  return result.stdout;
}

/* `check-binary` with no flag checks every tracked file; `--staged` checks what is about to be committed. */
const staged = process.argv.includes('--staged');
const paths = (staged ? git('diff', '--cached', '--name-only', '--diff-filter=AM') : git('ls-files')).split('\n').filter((path) => path !== '');
const binary = staged ? binaryPathsFromNumstat(git('diff', '--cached', '--numstat')) : binaryPathsFromEol(git('ls-files', '--eol'));
const problems = binaryProblems(paths, binary);
if (problems.length > 0) {
  process.stderr.write(`${formatBinaryProblems(problems)}\n`);
  process.exit(1);
}

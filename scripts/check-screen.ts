import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createCommittedScreen, createPrivateRepoScreen, loadBlogScreenConfig, loadPrivateRepoSlugs } from './blog-screen';
import { formatScreenFindings, isSecretFilePath, screenCommitMessage, screenFile } from '../src/lib/content-screen';
import type { ScreenFinding } from '../src/lib/content-screen';

/* Screens repository content, staged changes, commit messages, or pushed commit ranges for credentials, private network identifiers, local paths, session artefacts and drafting markers. */

const maxOutputBytes = 268_435_456;
const binaryProbeBytes = 8192;
const shortShaLength = 7;
const zeroShaPattern = /^0+$/u;
const usageErrorExitCode = 2;
const rawEntryParts = 2;
const rawModeFieldIndex = 1;
const rawStatusFieldCount = 5;

function gitBuffer(args: readonly string[]): Buffer {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], { encoding: null, maxBuffer: maxOutputBytes });
}

function gitText(args: readonly string[]): string {
  return gitBuffer(args).toString('utf8');
}

function isBinaryBuffer(buffer: Buffer): boolean {
  return buffer.subarray(0, binaryProbeBytes).includes(0);
}

interface RawEntry {
  readonly mode: string;
  readonly path: string;
}

function parseRawEntries(raw: Buffer): readonly RawEntry[] {
  const parts = raw.toString('utf8').split('\0');
  const entries: RawEntry[] = [];
  for (let index = 0; index + 1 < parts.length; index += rawEntryParts) {
    const meta = parts[index] ?? '';
    const path = parts[index + 1] ?? '';
    const fields = meta.split(' ');
    if (fields.length >= rawStatusFieldCount && path !== '') {
      entries.push({ mode: fields[rawModeFieldIndex] ?? '', path });
    }
  }

  return entries;
}

function isNonRegularMode(mode: string): boolean {
  return mode === '120000' || mode === '160000';
}

function screenAllTracked(root: string): readonly ScreenFinding[] {
  const paths = gitText(['ls-files', '-z']).split('\0').filter((path) => path !== '');
  const findings: ScreenFinding[] = [];
  for (const path of paths) {
    const absolute = join(root, path);
    // A symlink, or a submodule's directory, has no file content of this repository's to read.
    if (!lstatSync(absolute).isFile()) {
      continue;
    }
    if (isSecretFilePath(path)) {
      findings.push({ file: path, line: 1, message: 'secret or environment file must not be tracked', rule: 'secret file' });
      continue;
    }
    const content = readFileSync(absolute);
    if (isBinaryBuffer(content)) {
      continue;
    }
    findings.push(...checkedFile(path, content.toString('utf8')));
  }

  return findings;
}

function screenStaged(): readonly ScreenFinding[] {
  const entries = parseRawEntries(gitBuffer(['diff', '--cached', '--raw', '-z', '--no-renames', '--diff-filter=ACM']));
  const findings: ScreenFinding[] = [];
  for (const entry of entries) {
    if (isNonRegularMode(entry.mode)) {
      continue;
    }
    if (isSecretFilePath(entry.path)) {
      findings.push({ file: entry.path, line: 1, message: 'secret or environment file must not be staged', rule: 'secret file' });
      continue;
    }
    const content = gitBuffer(['show', `:${entry.path}`]);
    if (isBinaryBuffer(content)) {
      continue;
    }
    findings.push(...checkedFile(entry.path, content.toString('utf8')));
  }

  return findings;
}

function resolveCommits(spec: string): readonly string[] {
  const rangeParts = spec.split('..');
  let args: readonly string[];
  if (rangeParts.length === rawEntryParts) {
    const [left = '', right = ''] = rangeParts;
    if (zeroShaPattern.test(right)) {
      return [];
    }
    args = zeroShaPattern.test(left) ? ['rev-list', right, '--not', '--remotes'] : ['rev-list', `${left}..${right}`];
  } else {
    args = ['rev-list', spec];
  }

  return gitText(args).split('\n').filter((sha) => sha !== '');
}

function screenRange(spec: string): readonly ScreenFinding[] {
  const commits = resolveCommits(spec);
  const findings: ScreenFinding[] = [];
  for (const sha of commits) {
    const message = gitText(['log', '-1', '--format=%B', sha]);
    findings.push(...screenCommitMessage(message, `commit ${sha.slice(0, shortShaLength)}`));
    const entries = parseRawEntries(gitBuffer(['diff-tree', '-m', '--first-parent', '--no-commit-id', '--raw', '-z', '-r', '--root', '--no-renames', '--diff-filter=ACM', sha]));
    for (const entry of entries) {
      if (isNonRegularMode(entry.mode)) {
        continue;
      }
      if (isSecretFilePath(entry.path)) {
        findings.push({ file: `${sha.slice(0, shortShaLength)}:${entry.path}`, line: 1, message: 'secret or environment file in commit', rule: 'secret file' });
        continue;
      }
      const content = gitBuffer(['show', `${sha}:${entry.path}`]);
      if (isBinaryBuffer(content)) {
        continue;
      }
      findings.push(...checkedFile(entry.path, content.toString('utf8')).map((finding) => ({ ...finding, file: `${sha.slice(0, shortShaLength)}:${finding.file}` })));
    }
  }

  return findings;
}

function failUsage(message: string): never {
  process.stderr.write(`check-screen: ${message}\n`);
  process.exit(usageErrorExitCode);
}

type TextScreen = (text: string) => readonly ScreenFinding[];

const emptyScreen: TextScreen = () => [];
let warnedMissing = false;

function warnMissingLiveSources(): void {
  if (!warnedMissing) {
    process.stderr.write('blog-screen: live sources unavailable, BLOG_SCREEN_ALLOW_MISSING=1, static rules still apply\n');
    warnedMissing = true;
  }
}

function isAllowMissingError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT' && process.env.BLOG_SCREEN_ALLOW_MISSING === '1';
}

function loadCommitted(): { readonly allow: readonly string[]; readonly screen: TextScreen } {
  try {
    const config = loadBlogScreenConfig();

    return { allow: config.allow, screen: createCommittedScreen(config) };
  } catch (error) {
    if (isAllowMissingError(error)) {
      warnMissingLiveSources();

      return { allow: [], screen: emptyScreen };
    }

    return failUsage('blog-screen: cannot load private sources. Check the configuration (if sensitive/ is an empty submodule, run git submodule update --init), inventories and gh authentication.');
  }
}

function loadLiveRepos(allow: readonly string[]): TextScreen {
  try {
    return createPrivateRepoScreen(allow, loadPrivateRepoSlugs());
  } catch (error) {
    if (isAllowMissingError(error)) {
      warnMissingLiveSources();

      return emptyScreen;
    }

    return failUsage('blog-screen: cannot load private sources. Check the configuration (if sensitive/ is an empty submodule, run git submodule update --init), inventories and gh authentication.');
  }
}

const args = process.argv.slice(2);
const liveRequested = args[0] === '--live';
if (liveRequested) {
  args.shift();
}
const isCommitMsgMode = args.length === rawEntryParts && args[0] === '--commit-msg';
const emptyCommitted: { readonly allow: readonly string[]; readonly screen: TextScreen } = { allow: [], screen: emptyScreen };
const committedState = isCommitMsgMode ? emptyCommitted : loadCommitted();
const liveRepos = liveRequested && !isCommitMsgMode ? loadLiveRepos(committedState.allow) : emptyScreen;

function checkedFile(path: string, text: string): readonly ScreenFinding[] {
  const results = screenFile(path, text);

  return /\.md$/iu.test(path) ? [...results, ...committedState.screen(text), ...liveRepos(text)] : results;
}

let findings: readonly ScreenFinding[];

if (args.length === 0) {
  findings = screenAllTracked(process.cwd());
} else if (args.length === 1 && args[0] === '--staged') {
  findings = screenStaged();
} else if (args.length === rawEntryParts && args[0] === '--commit-msg') {
  const file = args[1] ?? '';
  findings = screenCommitMessage(readFileSync(file, 'utf8'), file);
} else if (args.length === rawEntryParts && args[0] === '--range') {
  findings = screenRange(args[1] ?? '');
} else if (args.length === rawEntryParts + 1 && args[0] === '--push-range') {
  const localSha = args[1] ?? '';
  const remoteSha = args[rawEntryParts] ?? '';
  findings = screenRange(`${remoteSha}..${localSha}`);
} else {
  failUsage(`unknown arguments (${args.join(' ')}); expected none, --staged, --commit-msg <file>, --range <spec>, or --push-range <local> <remote>`);
}

if (findings.length > 0) {
  process.stderr.write(`${formatScreenFindings(findings)}\n`);
  process.exit(1);
}

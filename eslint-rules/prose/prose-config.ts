/* The prose rules of src/lib/prose as an ESLint plugin over markdown, one ESLint rule per prose rule id. Each rule runs the extraction and checks of src/lib/prose over the file's text, so ESLint supplies the files, the reporting and the editor integration and nothing about what counts as a finding. */

import { readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import markdown from '@eslint/markdown';
import type { Linter, Rule } from 'eslint';

import { banListPath, banListSchema } from '../../src/lib/prose/ban-list';
import { compareWithBaseline, readBaseline } from '../../src/lib/prose/baseline';
import type { Baseline, Problem } from '../../src/lib/prose/baseline';
import { checkDocument, rules as proseRules } from '../../src/lib/prose/check';
import type { Finding, Resources } from '../../src/lib/prose/check';
import { americanismsPath } from '../../src/lib/prose/americanisms';
import { extractProse } from '../../src/lib/prose/extract';
import { allowlistPath, articleExceptionsPath, isProseFile, loadResources, participlesPath } from '../../src/lib/prose/resources';

export const baselinePath = 'data/prose-baseline.json';

/** The markdown files the rules are wired to; which of them are prose is decided by `isProseFile`. */
export const proseFiles = ['*.md', 'docs/**/*.md', '{posts,pages,topics,repos}/**/*.md'];

interface Loaded {
  readonly stamp: string;
  readonly resources: Resources;
  readonly baseline: Baseline;
}

const loaded = new Map<string, Loaded>();
const checked = new WeakMap<object, readonly Finding[]>();

function modified(path: string): string {
  return String(statSync(path, { throwIfNoEntry: false })?.mtimeMs);
}

/* The word lists and baseline of a checkout, read again when one changes, since an editor keeps the plugin loaded between edits. */
function load(root: string): Loaded {
  const stamp = [allowlistPath, americanismsPath, articleExceptionsPath, banListPath, participlesPath, baselinePath].map((path) => modified(join(root, path))).join(' ');
  const cached = loaded.get(root);
  if (cached?.stamp === stamp) {
    return cached;
  }
  const baseline = statSync(join(root, baselinePath), { throwIfNoEntry: false }) === undefined ? new Map() : readBaseline(JSON.parse(readFileSync(join(root, baselinePath), 'utf8')));
  const fresh = { baseline, resources: loadResources(root), stamp };
  loaded.set(root, fresh);

  return fresh;
}

function describe(problem: Exclude<Problem, { readonly kind: 'stale-file' }>): { readonly message: string; readonly line: number; readonly column: number } {
  if (problem.kind === 'new') {
    return { column: problem.finding.column, line: problem.finding.line, message: `${problem.finding.message} (${problem.finding.suggestion})` };
  }

  return { column: 1, line: 1, message: `"${problem.evidence}" no longer applies ${String(problem.excess)} time(s); remove it from ${baselinePath} (pnpm jiti scripts/check-prose.ts --shrink-baseline)` };
}

function proseRule(id: string, description: string): Rule.RuleModule {
  return {
    create(context) {
      const path = relative(context.cwd, context.filename).split(sep).join('/');
      if (!isProseFile(path)) {
        return {};
      }

      return {
        root() {
          const { baseline, resources } = load(context.cwd);
          const findings = checked.get(context.sourceCode) ?? checkDocument(extractProse(path, context.sourceCode.text), resources);
          checked.set(context.sourceCode, findings);
          const allowed = baseline.get(path)?.get(id);
          const problems = compareWithBaseline(new Map([[path, findings.filter((finding) => finding.rule === id)]]), new Map(allowed === undefined ? [] : [[path, new Map([[id, allowed]])]]), false);
          for (const problem of problems) {
            if (problem.kind !== 'stale-file') {
              const { column, line, message } = describe(problem);
              context.report({ loc: { column, line }, message });
            }
          }
        },
      };
    },
    meta: { docs: { description }, schema: [], type: 'problem' },
  };
}

/**
 * Every prose rule id with what it enforces: the fixed rules, and one `ai-<id>` per entry of the ban list in place of the `ai-*` rule that reports them.
 * @param root - The checkout whose ban list to read.
 * @returns The id and summary of each rule.
 */
export function proseRuleSummaries(root: string): readonly (readonly [string, string])[] {
  const banList = banListSchema.parse(JSON.parse(readFileSync(join(root, banListPath), 'utf8')));

  return [...proseRules.filter((rule) => rule.category !== 'ai-style').map((rule) => [rule.id, rule.summary] as const), ...banList.map((entry) => [`ai-${entry.id}`, entry.reason] as const)];
}

/**
 * The configuration that lints the prose of a checkout's markdown. Inline `eslint-disable` comments are ignored, so the baseline and the word lists are the only exceptions.
 * @param root - The checkout whose ban list names the `ai-` rules.
 * @returns The flat config block.
 */
export function proseConfig(root: string): Linter.Config {
  const summaries = proseRuleSummaries(root);

  return {
    files: proseFiles,
    language: 'markdown/gfm',
    languageOptions: { frontmatter: 'yaml', math: true },
    linterOptions: { noInlineConfig: true },
    plugins: { markdown, prose: { rules: Object.fromEntries(summaries.map(([id, summary]) => [id, proseRule(id, summary)])) } },
    rules: Object.fromEntries(summaries.map(([id]) => [`prose/${id}`, 'error'])),
  };
}

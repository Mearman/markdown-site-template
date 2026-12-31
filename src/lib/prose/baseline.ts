/* The baseline of prose findings that predate the checker. An entry allows a file a number of findings of one rule with one piece of evidence (the word, phrase or opening words that broke it), so a new misspelling in a file that already has one still fails, a fixed finding makes its entry stale, and the baseline can only shrink. Line numbers are not part of the key, so an edit elsewhere in a file does not disturb it. */

import { z } from 'zod';

import type { Finding } from './check';

/** File path, then rule id, then evidence, then how many findings of it the file may have. */
export const baselineSchema = z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number().int().positive())));

export type Baseline = ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, number>>>;

export type Problem =
  | { readonly kind: 'new'; readonly path: string; readonly finding: Finding }
  | { readonly kind: 'stale-file'; readonly path: string }
  | { readonly kind: 'stale-entry'; readonly path: string; readonly rule: string; readonly evidence: string; readonly excess: number };

/**
 * Reads a parsed baseline file.
 * @param parsed - The JSON value of the baseline file.
 * @returns The baseline.
 * @throws ZodError - when the value is not the nested record of positive counts.
 */
export function readBaseline(parsed: unknown): Baseline {
  return new Map(Object.entries(baselineSchema.parse(parsed)).map(([path, rules]) => [path, new Map(Object.entries(rules).map(([rule, evidence]) => [rule, new Map(Object.entries(evidence))]))]));
}

function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The baseline as committed: every level sorted and empty entries dropped, so the file only changes when its content does.
 * @param baseline - The baseline.
 * @returns Pretty-printed JSON ending in a newline.
 */
export function writeBaseline(baseline: Baseline): string {
  const files = [...baseline]
    .map(([path, rules]) => [path, [...rules].map(([rule, evidence]) => [rule, [...evidence].filter(([, count]) => count > 0).sort(([a], [b]) => byCodePoint(a, b))] as const).filter(([, evidence]) => evidence.length > 0).sort(([a], [b]) => byCodePoint(a, b))] as const)
    .filter(([, rules]) => rules.length > 0)
    .sort(([a], [b]) => byCodePoint(a, b));

  return `${JSON.stringify(Object.fromEntries(files.map(([path, rules]) => [path, Object.fromEntries(rules.map(([rule, evidence]) => [rule, Object.fromEntries(evidence)]))])), undefined, 2)}\n`;
}

function tally(findings: readonly Finding[]): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const counts = new Map<string, Map<string, number>>();
  for (const finding of findings) {
    const rule = counts.get(finding.rule) ?? new Map<string, number>();
    rule.set(finding.evidence, (rule.get(finding.evidence) ?? 0) + 1);
    counts.set(finding.rule, rule);
  }

  return counts;
}

/**
 * Compares the findings with the baseline.
 * @param found - The findings of each checked file, by repo-relative path; a file with none maps to an empty list.
 * @param baseline - The committed baseline.
 * @param whole - Whether every prose file was checked, so a baseline file missing from `found` no longer exists.
 * @returns Each finding beyond what the baseline allows (the first findings in file order use up the allowance), each entry that allows more than is found, and each listed file that is gone; in path, then file, order.
 */
export function compareWithBaseline(found: ReadonlyMap<string, readonly Finding[]>, baseline: Baseline, whole: boolean): readonly Problem[] {
  const problems: Problem[] = [];
  for (const [path, findings] of [...found].sort(([a], [b]) => byCodePoint(a, b))) {
    const allowed = baseline.get(path);
    const used = new Map<string, number>();
    for (const finding of findings) {
      const key = `${finding.rule}\u0000${finding.evidence}`;
      const count = (used.get(key) ?? 0) + 1;
      used.set(key, count);
      if (count > (allowed?.get(finding.rule)?.get(finding.evidence) ?? 0)) {
        problems.push({ finding, kind: 'new', path });
      }
    }
    const counts = tally(findings);
    for (const [rule, evidence] of allowed ?? []) {
      for (const [text, count] of evidence) {
        const excess = count - (counts.get(rule)?.get(text) ?? 0);
        if (excess > 0) {
          problems.push({ evidence: text, excess, kind: 'stale-entry', path, rule });
        }
      }
    }
  }
  if (whole) {
    for (const path of [...baseline.keys()].sort(byCodePoint)) {
      if (!found.has(path)) {
        problems.push({ kind: 'stale-file', path });
      }
    }
  }

  return problems;
}

/**
 * The baseline with every allowance cut to what is still found: an entry never grows and no file, rule or evidence is added.
 * @param found - The findings of every prose file.
 * @param baseline - The committed baseline.
 * @returns The shrunk baseline.
 */
export function shrinkBaseline(found: ReadonlyMap<string, readonly Finding[]>, baseline: Baseline): Baseline {
  return new Map(
    [...baseline].map(([path, rules]) => {
      const counts = tally(found.get(path) ?? []);

      return [path, new Map([...rules].map(([rule, evidence]) => [rule, new Map([...evidence].map(([text, count]) => [text, Math.min(count, counts.get(rule)?.get(text) ?? 0)]))]))];
    }),
  );
}

/**
 * The baseline that allows exactly the findings given, for a repository that has none yet.
 * @param found - The findings of every prose file.
 * @returns A baseline listing each.
 */
export function baselineOf(found: ReadonlyMap<string, readonly Finding[]>): Baseline {
  return new Map([...found].map(([path, findings]) => [path, tally(findings)]));
}

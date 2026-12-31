import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { proseRuleSummaries } from '../eslint-rules/prose/prose-config';
import { loadSources } from '../src/lib/load';
import { baselineOf, readBaseline, shrinkBaseline, writeBaseline } from '../src/lib/prose/baseline';
import { checkDocument } from '../src/lib/prose/check';
import type { Finding } from '../src/lib/prose/check';
import { extractProse } from '../src/lib/prose/extract';
import { isProseFile, loadResources } from '../src/lib/prose/resources';

/* Maintains the prose checks that ESLint runs (eslint-rules/prose), for what a per-file lint cannot do. Usage:
   check-prose --shrink-baseline: rewrites the baseline cut to what is still found in every prose file, adding nothing; writes the full current set only when there is no baseline yet.
   check-prose --list-rules: prints every rule id and what it enforces, tab-separated.
   Exits 2 on any other argument. */

const baselinePath = 'data/prose-baseline.json';
const root = process.cwd();
const [option, ...rest] = process.argv.slice(2);

if (option === '--list-rules' && rest.length === 0) {
  process.stdout.write(proseRuleSummaries(root).map(([id, summary]) => `${id}\t${summary}\n`).join(''));
} else if (option === '--shrink-baseline' && rest.length === 0) {
  const resources = loadResources(root);
  const paths = [...loadSources(root).sources.files.keys()].filter(isProseFile).sort();
  const found = new Map<string, readonly Finding[]>(paths.map((path) => [path, checkDocument(extractProse(path, readFileSync(join(root, path), 'utf8')), resources)]));
  const hasBaseline = statSync(join(root, baselinePath), { throwIfNoEntry: false }) !== undefined;
  mkdirSync(dirname(join(root, baselinePath)), { recursive: true });
  writeFileSync(join(root, baselinePath), writeBaseline(hasBaseline ? shrinkBaseline(found, readBaseline(JSON.parse(readFileSync(join(root, baselinePath), 'utf8')))) : baselineOf(found)));
} else {
  process.stderr.write('check-prose: the only options are --shrink-baseline and --list-rules; pnpm check:prose lints the prose\n');
  process.exit(2);
}

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { analyse, docId } from '../src/lib/analyse';
import { graphTitleForUrl } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { fetchWithRetry } from '../src/lib/fetch-retry';
import { externalTitlesSchema, titleFromHtml } from '../src/lib/external';
import { externalLinks } from '../src/lib/graph';
import { fetchedDataDirectory, loadSources } from '../src/lib/load';
import { buildModel, isListed } from '../src/lib/model';

/* Fetches the real title of every external page the listed published documents link to that has neither a title in the published bibliography (`title-short` or `title` in `data/references.json` or a published footnote) nor a fetched one yet, and writes the fetched titles of the pages still linked to the uncommitted fetched-data cache that the build reads. A page whose title cannot be fetched is named on stderr and recorded with no title, so the site labels it from its URL unless a title is added in `data/references.json`. */
const root = process.cwd();
const directory = join(root, fetchedDataDirectory);
const path = join(directory, 'external-titles.json');
const existing = existsSync(path) ? externalTitlesSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) : {};
const { allFiles, references, sources } = loadSources(root);
const model = buildModel(sources);
const analysis = analyse(model, allFiles, { references: parseReferences(references) });
const listed = new Set(model.docs.filter((doc) => isListed(doc) && (doc.kind === 'post' || doc.kind === 'page')).map((doc) => docId(doc)));
const linked = externalLinks(analysis, listed).linked.filter((link) => graphTitleForUrl(analysis.bibliography, link) === undefined);
const missing = linked.filter((link) => existing[link] === undefined);
const fetched = await Promise.all(
  missing.map(async (url) => {
    try {
      const response = await fetchWithRetry(url, { headers: { 'user-agent': 'Mozilla/5.0' }, redirect: 'follow' });
      const title = response.ok ? titleFromHtml(await response.text()) : undefined;
      if (title === undefined) {
        process.stderr.write(`no title fetched for ${url} (status ${String(response.status)})\n`);
      }

      return [url, title] as const;
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : error instanceof Error ? error.message : String(error);
      process.stderr.write(`no title fetched for ${url} (${cause})\n`);

      return [url, undefined] as const;
    }
  }),
);
const added = Object.fromEntries(fetched.flatMap(([url, title]) => (title === undefined ? [] : [[url, title] as const])));
const still = new Set(linked);
const merged = Object.fromEntries(Object.entries({ ...existing, ...added }).filter(([url]) => still.has(url)).sort(([a], [b]) => a.localeCompare(b)));
mkdirSync(directory, { recursive: true });
writeFileSync(path, `${JSON.stringify(merged, null, 2)}\n`);
process.stdout.write(`Added ${String(Object.keys(added).length)} title(s).\n`);

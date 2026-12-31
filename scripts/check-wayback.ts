import { parseMarkdown } from '../src/lib/analyse';
import { parseReferences } from '../src/lib/citations';
import { loadSources } from '../src/lib/load';
import { buildModel } from '../src/lib/model';
import { canonicalWayback, captures, isWaybackReplay, verifyCapture } from '../src/lib/wayback';

const loaded = loadSources(process.cwd());
const { docs } = buildModel(loaded.sources);
const targets = new Map<string, string[]>();
for (const entry of parseReferences(loaded.references)) {
  if (entry.archive === undefined || !isWaybackReplay(entry.archive)) {
    continue;
  }
  const canonical = canonicalWayback(entry.archive);
  const location = `data/references.json#${entry.id}`;
  if (entry.archive !== canonical) {
    process.stderr.write(`${location} invalid Wayback link ${entry.archive}\n`);
    process.exitCode = 1;
    continue;
  }
  const target = entry.archive.split('#')[0] ?? entry.archive;
  const locations = targets.get(target) ?? [];
  locations.push(location);
  targets.set(target, locations);
}
for (const doc of docs) {
  for (const { url, canonical, line } of captures(parseMarkdown(doc.body))) {
    const location = `${doc.path}:${String(line)}`;
    if (url !== canonical) {
      process.stderr.write(`${location} invalid Wayback link ${url}\n`);
      process.exitCode = 1;
      continue;
    }
    const target = url.split('#')[0] ?? url;
    const locations = targets.get(target) ?? [];
    locations.push(location);
    targets.set(target, locations);
  }
}

// Pull one promise at a time so a rate limit can stop the scan before another request.
async function* checks() {
  for (const [url, locations] of targets) {
    yield verifyCapture(url).then((failure) => ({ failure, locations, url }));
  }
}

let attempted = 0;
let verified = 0;
for await (const { failure, locations, url } of checks()) {
  attempted += 1;
  if (failure === undefined) {
    verified += 1;
  } else {
    process.stderr.write(`${locations.join(', ')} ${failure} ${url}\n`);
    process.exitCode = 1;
    if (failure === 'HTTP 429') {
      process.stderr.write('Wayback rate limit reached. Retry later.\n');
      break;
    }
  }
}
process.stdout.write(`Verified ${String(verified)} of ${String(targets.size)} distinct Wayback captures. ${String(targets.size - attempted)} unchecked.\n`);

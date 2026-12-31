import { loadSources } from '../src/lib/load';
import { buildModel } from '../src/lib/model';
import { missingPublishedUrls, requiredPublishedUrls, servedUrlsFromDocs } from '../src/lib/published-urls';

/* Compares every published post and page URL served by the working tree (directly or via redirect) against the permanent URLs (direct URLs, slug filename overrides and redirectFrom entries) on the git baseline commit(s). Fails when a renamed, unpublished or deleted post or page drops a URL that main serves. */

const root = process.cwd();
const required = requiredPublishedUrls(root, process.env.PUBLISHED_URLS_BASE);
const model = buildModel(loadSources(root).sources);
const missing = missingPublishedUrls(required, servedUrlsFromDocs(model.docs));

if (missing.length > 0) {
  for (const url of missing) {
    process.stderr.write(`${url}: missing from the working tree; list its former slug in the renamed file's redirectFrom, or keep the filename and set slug\n`);
  }
  process.stderr.write(`check-urls: ${String(missing.length)} published URL(s) missing\n`);
  process.exit(1);
}

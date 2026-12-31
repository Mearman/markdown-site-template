import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { siteOrigin } from '../../src/lib/analyse';
import { loadSources } from '../../src/lib/load';
import { buildModel } from '../../src/lib/model';
import { permanentUrlsFromDocs, requiredPublishedUrls } from '../../src/lib/published-urls';

/* Checks that every published post and page URL and non-alias redirect from the git baseline commit(s) and from the current tree still reaches a published page in the built site, directly or through one redirect, so a rename that drops its former slug from `redirectFrom` fails here without a hand-maintained manifest. */
const root = process.cwd();
const out = join(root, 'out');
const urls = [
  ...new Set([
    ...requiredPublishedUrls(root, process.env.PUBLISHED_URLS_BASE),
    ...permanentUrlsFromDocs(buildModel(loadSources(root).sources).docs),
  ]),
].sort();

/* The built page at a site path; a missing page fails the test with `missing` as the reason. */
function html(url: string, missing: string): string {
  const file = join(out, url, 'index.html');
  if (!existsSync(file)) {
    throw new Error(`no page at ${url}: ${missing}`);
  }

  return readFileSync(file, 'utf8');
}

function canonical(page: string): string | undefined {
  const tag = [...page.matchAll(/<link\b[^>]*>/gu)].map((match) => match[0]).find((candidate) => candidate.includes('rel="canonical"'));

  return tag === undefined ? undefined : /href="([^"]*)"/u.exec(tag)?.[1];
}

function refreshTarget(page: string): string | undefined {
  return /<meta content="0;url=([^"]*)" http-equiv="refresh"\/>/u.exec(page)?.[1];
}

/* A published post or page: canonical at its own address, not a redirect, and carrying its article body, which the "not written yet" placeholder and a redirect do not (listed items also carry `data-pagefind-body`, while unlisted items intentionally omit it). */
function expectPublishedPage(url: string, page: string, label: string): void {
  expect(refreshTarget(page), `${label}: ${url} redirects again`).toBeUndefined();
  expect(canonical(page), label).toBe(`${siteOrigin}${url}`);
  expect(page, label).toContain('data-article-body');
}

describe('every published URL from the baseline and current tree', () => {
  it('is non-empty', () => {
    expect(urls.length).toBeGreaterThan(0);
  });

  it.each(urls)('%s still reaches a published page, directly or through one redirect', (url) => {
    const page = html(url, "it is gone from the built site; list its former slug in the renamed file's redirectFrom, or keep the filename and set slug");
    const target = refreshTarget(page);
    if (target === undefined) {
      expectPublishedPage(url, page, url);

      return;
    }
    expect(canonical(page), `${url} redirects to ${target} but names another canonical address`).toBe(`${siteOrigin}${target}`);
    expectPublishedPage(target, html(target, `${url} redirects there`), `${url} redirects to ${target}`);
  });
});

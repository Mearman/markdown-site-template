import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

import matter from 'gray-matter';

import { siteOrigin } from '../src/lib/analyse';
import { loadSources } from '../src/lib/load';
import { resolveLocation } from '../src/lib/paths';
import { checkSubject, proposeSlug } from '../src/lib/quality/check';

/* Prints, for every post and page or only the files named, its path, its slug, the slug the rules would accept for its title, its title and the slug and title rules it breaks, tab-separated. The rules themselves are enforced by ESLint (eslint-rules/quality). An option or a named file that does not exist exits with 2. */

const root = process.cwd();
const named = process.argv.slice(2).map((arg) => (isAbsolute(arg) ? relative(root, arg) : arg).split(sep).join('/'));
const missing = named.filter((path) => !existsSync(join(root, path)));
if (missing.length > 0) {
  process.stderr.write(missing.map((path) => `propose-slugs: ${path} does not exist\n`).join(''));
  process.exit(2);
}

const files = named.length === 0 ? loadSources(root).sources.files : new Map(named.map((path) => [path, readFileSync(join(root, path), 'utf8')]));

for (const [path, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
  const parsed = matter(text);
  const data: Record<string, unknown> = parsed.data;
  const { slug, title } = data;
  const located = resolveLocation(path, typeof slug === 'string' ? slug : undefined);
  if (located === undefined || (located.kind !== 'post' && located.kind !== 'page') || typeof title !== 'string') {
    continue;
  }
  const last = located.slug.split('/').at(-1) ?? located.slug;
  const address = `${siteOrigin}${located.url}`;
  const prefix = address.slice(0, address.length - last.length - '/'.length);
  const broken = checkSubject({ address, body: parsed.content, slug: last, title }).map((violation) => violation.rule);
  process.stdout.write(`${[path, last, proposeSlug(title, prefix), title, broken.join(',')].join('\t')}\n`);
}

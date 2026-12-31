import { readFileSync, writeFileSync } from 'node:fs';
import { relative, sep } from 'node:path';

import matter from 'gray-matter';

import { parseMarkdown } from '../src/lib/analyse';
import { locate } from '../src/lib/paths';
import { captures, fixCaptures } from '../src/lib/wayback';

for (const file of process.argv.slice(2)) {
  const path = relative(process.cwd(), file).split(sep).join('/');
  if (!locate(path)) {
    continue;
  }
  const source = readFileSync(file, 'utf8');
  const { content, data } = matter(source);
  if (data.ghost === true) {
    continue;
  }
  try {
    const fixed = fixCaptures(content, captures(parseMarkdown(content)));
    if (fixed !== content) {
      writeFileSync(file, source.slice(0, source.length - content.length) + fixed);
    }
  } catch (error) {
    throw new Error(`${path}: ${String(error)}`, { cause: error });
  }
}

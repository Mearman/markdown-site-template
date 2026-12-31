import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { formatScreenFindings, screenBuiltFile } from '../../src/lib/content-screen';
import { siteConfig } from '../../src/site.config';

const out = join(process.cwd(), 'out');

function collectBuiltTextFiles(directory: string): readonly string[] {
  return readdirSync(directory).flatMap((entry) => {
    const absolute = join(directory, entry);
    if (statSync(absolute).isDirectory()) {
      return entry === '_next' ? [] : collectBuiltTextFiles(absolute);
    }

    return entry.endsWith('.html') || entry.endsWith('.json') ? [absolute] : [];
  });
}

describe('built output content screen', () => {
  it('finds built HTML, graph.json and Pagefind JSON files to screen', () => {
    expect(existsSync(out)).toBe(true);
    const files = collectBuiltTextFiles(out).map((file) => relative(out, file).split(sep).join('/'));
    expect(files).toContain('index.html');
    expect(files).toContain('graph.json');
    expect(files.some((file) => file.startsWith('pagefind/') && file.endsWith('.json'))).toBe(true);
  });

  it('contains no credentials, private network identifiers, local paths, session URLs, drafting markers or private repo blob links', () => {
    const files = collectBuiltTextFiles(out);
    const findings = files.flatMap((file) => screenBuiltFile(relative(out, file).split(sep).join('/'), readFileSync(file, 'utf8')));

    expect(formatScreenFindings(findings)).toBe('');
  });

  it('rejects leaked drafting markers, credentials and private repo links in built output', () => {
    const sampleLength = 24;
    expect(screenBuiltFile('posts/x/index.html', '<p>Sensitive: private plan figures</p>').map((f) => f.rule)).toContain('drafting marker');
    expect(screenBuiltFile('graph.json', `{"token":"ghp_${'a'.repeat(sampleLength)}"}`).map((f) => f.rule)).toContain('credential');
    expect(screenBuiltFile('posts/x/index.html', `<a href="https://github.com/${siteConfig.repository}/blob/main/a.obj">src</a>`).map((f) => f.rule)).toContain(
      'private repository blob link',
    );
  });
});

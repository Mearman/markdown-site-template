import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { Linter } from 'eslint';
import { afterEach, describe, expect, it } from 'vitest';

import { maxDescriptionLength, qualityConfig } from '../eslint-rules/quality/quality-config';

const post = 'posts/2024-05-01-wayback-machine-mcp-server.md';
const title = 'Wayback Machine as an MCP server';
const roots: string[] = [];

function page(front: string, body = `# ${title}\n\nBody.\n`): string {
  return `---\ntitle: ${title}\n${front}---\n${body}`;
}

/* The rules broken, by id and severity, for a file in a throwaway content tree. */
function lint(path: string, text: string, files: Readonly<Record<string, string>> = {}): readonly string[] {
  const root = mkdtempSync(join(tmpdir(), 'quality-eslint-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }

  return new Linter({ cwd: root }).verify(text, [qualityConfig()], { filename: join(root, path) }).map((message) => `${message.ruleId ?? message.message}:${String(message.severity)}`);
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe('the quality ESLint rules', () => {
  it('passes good content and fails a post without its heading', () => {
    expect(lint(post, page(''))).toEqual([]);
    expect(lint(post, page('', 'Body.\n'))).toEqual(['quality/title-heading:2']);
  });

  it('checks the description on every kind of page, and slugs and titles only on posts and pages', () => {
    const repeated = page(`description: ${title} for links.\n`);

    expect(lint('topics/ai.md', repeated)).toEqual(['quality/description-repeats-title:2']);
    expect(lint('topics/ai.md', '---\ntitle: AI\n---\n# AI\n')).toEqual([]);
  });

  it('warns, without failing, about a description too long for a preview', () => {
    const long = 'Every link, kept. '.repeat(maxDescriptionLength);

    expect(lint(post, page(`description: ${long}\n`))).toEqual(['quality/description-length:1']);
  });

  it('refuses card artwork of any shape but 16:9', () => {
    const svg = (size: string): Readonly<Record<string, string>> => ({ 'public/graphics/a.svg': `<svg viewBox="0 0 ${size}"></svg>` });
    const text = page('image: /graphics/a.svg\n');

    expect(lint(post, text, svg('1280 720'))).toEqual([]);
    expect(lint(post, text, svg('800 615'))).toEqual(['quality/card-artwork-shape:2']);
  });
});

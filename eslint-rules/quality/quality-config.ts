/* The slug, title, description and card artwork rules as an ESLint plugin over markdown, one ESLint rule per rule id. The slug, title and description rules are the pure functions of src/lib/quality, so ESLint supplies the files and the reporting and nothing about what counts as a violation. */

import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import markdown from '@eslint/markdown';
import type { Linter, Rule } from 'eslint';
import matter from 'gray-matter';

import { siteOrigin } from '../../src/lib/analyse';
import { ogSize } from '../../src/lib/og';
import { resolveLocation } from '../../src/lib/paths';
import { checkDescription, checkSubject } from '../../src/lib/quality/check';
import type { RuleId, Violation } from '../../src/lib/quality/check';

/** The markdown files that are pages of the site. */
export const qualityFiles = ['{posts,pages,topics,repos}/**/*.md'];

/** The longest description a link preview or a search result shows without cutting it. */
export const maxDescriptionLength = 160;

/* Card artwork is cropped to the card's shape, so artwork of one known shape loses a known strip: see docs/writing-content.md. */
const artwork = { height: 9, width: 16 } as const;

type QualityRuleId = RuleId | 'card-artwork-shape' | 'description-length';

const summaries: Readonly<Record<QualityRuleId, string>> = {
  'card-artwork-shape': `The \`image\` artwork is ${String(artwork.width)}:${String(artwork.height)}, so the ${String(ogSize.width)} by ${String(ogSize.height)} card crops only its margins.`,
  'description-length': `The description is at most ${String(maxDescriptionLength)} characters.`,
  'description-repeats-title': 'The description says what the title leaves out.',
  'slug-date': 'The slug carries no date.',
  'slug-doubled-word': 'The slug has no word twice in a row.',
  'slug-kind-word': 'The slug names the subject, not the kind of page.',
  'slug-length': 'The address fits on one line.',
  'slug-misses-subject': 'The slug names the subject of the title.',
  'slug-not-in-title': "The slug is made of the title's words.",
  'slug-too-short': 'The slug has enough content words.',
  'slug-trailing-stop-word': 'The slug ends on a content word.',
  'title-bare-label': 'The title states a claim, not a topic label.',
  'title-case': 'The title is in sentence case.',
  'title-doubled-word': 'The title has no word twice in a row.',
  'title-head-length': 'The head of the title fits a search result.',
  'title-heading': "The body opens with the title's heading.",
  'title-length': 'The pinned title fits a phone.',
  'title-shouting': 'The title is not in capitals.',
  'title-too-short': 'The title has enough content words.',
  'title-trailing-punctuation': 'The title ends on a word or a question mark.',
  'title-vague-opener': 'The title starts with its subject.',
};

/* Rules that report without failing the check. */
const advisory: ReadonlySet<string> = new Set<QualityRuleId>(['description-length']);

interface Finding {
  readonly rule: QualityRuleId;
  readonly message: string;
  readonly line: number;
}

const checked = new WeakMap<object, readonly Finding[]>();

/* The line of a front-matter key, else the first line. */
function lineOf(text: string, key: string): number {
  return Math.max(text.split('\n').findIndex((line) => line.startsWith(`${key}:`)), 0) + 1;
}

function artworkViolation(root: string, image: string): string | undefined {
  const viewBox = /<svg[^>]*\sviewBox="0 0 ([\d.]+) ([\d.]+)"/u.exec(readFileSync(join(root, 'public', image), 'utf8'));
  const [, width, height] = viewBox ?? [];
  if (Number(width) * artwork.height === Number(height) * artwork.width) {
    return undefined;
  }
  const shape = width === undefined || height === undefined ? 'has no viewBox starting at 0 0' : `is ${width} by ${height}`;

  return `${image} ${shape}; the card crops it, so draw it at ${String(artwork.width)}:${String(artwork.height)}`;
}

function check(root: string, path: string, text: string): readonly Finding[] {
  const parsed = matter(text);
  const data: Record<string, unknown> = parsed.data;
  const { description, image, slug, title } = data;
  const found: Finding[] = [];
  const add = ({ message, rule }: Violation): void => {
    const key = rule.startsWith('slug-') && typeof slug === 'string' ? 'slug' : rule.startsWith('description-') ? 'description' : 'title';
    found.push({ line: lineOf(text, key), message, rule });
  };
  const located = resolveLocation(path, typeof slug === 'string' ? slug : undefined);
  /* Topics and repository notes are named by their paths, and a file without a title already fails the build. */
  if (located !== undefined && (located.kind === 'post' || located.kind === 'page') && typeof title === 'string') {
    const last = located.slug.split('/').at(-1) ?? located.slug;
    checkSubject({ address: `${siteOrigin}${located.url}`, body: parsed.content, slug: last, title }).forEach(add);
  }
  if (typeof description === 'string') {
    if (typeof title === 'string') {
      checkDescription(title, description).forEach(add);
    }
    if (description.length > maxDescriptionLength) {
      found.push({ line: lineOf(text, 'description'), message: `the description is ${String(description.length)} characters, over the ${String(maxDescriptionLength)} a preview shows; shorten it by ${String(description.length - maxDescriptionLength)} or more`, rule: 'description-length' });
    }
  }
  if (typeof image === 'string') {
    const message = artworkViolation(root, image);
    if (message !== undefined) {
      found.push({ line: lineOf(text, 'image'), message, rule: 'card-artwork-shape' });
    }
  }

  return found;
}

function qualityRule(id: string, description: string): Rule.RuleModule {
  return {
    create(context) {
      return {
        root() {
          const path = relative(context.cwd, context.filename).split(sep).join('/');
          const findings = checked.get(context.sourceCode) ?? check(context.cwd, path, context.sourceCode.text);
          checked.set(context.sourceCode, findings);
          for (const { line, message } of findings.filter((finding) => finding.rule === id)) {
            context.report({ loc: { column: 1, line }, message });
          }
        },
      };
    },
    meta: { docs: { description }, schema: [], type: 'problem' },
  };
}

/**
 * The configuration that checks the slug, title, description and card artwork of the site's pages. Inline `eslint-disable` comments are ignored.
 * @returns The flat config block.
 */
export function qualityConfig(): Linter.Config {
  const entries = Object.entries(summaries);

  return {
    files: qualityFiles,
    language: 'markdown/gfm',
    languageOptions: { frontmatter: 'yaml', math: true },
    linterOptions: { noInlineConfig: true },
    plugins: { markdown, quality: { rules: Object.fromEntries(entries.map(([id, summary]) => [id, qualityRule(id, summary)])) } },
    rules: Object.fromEntries(entries.map(([id]) => [`quality/${id}`, advisory.has(id) ? 'warn' : 'error'])),
  };
}

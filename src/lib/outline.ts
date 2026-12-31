import GithubSlugger from 'github-slugger';
import { toString as nodeText } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import type { FootnoteDefinition, Heading } from 'mdast';

import { parseMarkdown } from './analyse';
import { footnotesHeading } from './footnotes';
import type { OutlineEntry } from './trail';

/* The page title is the single level-one heading, so the outline starts below it. */
const shallowest = 2;
const deepest = 4;

/**
 * The headings a reader can navigate to, in document order, with the ids the renderer gives them.
 * @param markdown - A document body.
 * @returns Every level two to four heading with its id (github-slugger, the algorithm the renderer's slugger and `headingIds` use, so duplicates are suffixed identically), then the references heading the renderer adds below a document that has footnotes, which no heading in the source writes.
 */
export function outlineOf(markdown: string): readonly OutlineEntry[] {
  const slugger = new GithubSlugger();
  const entries: OutlineEntry[] = [];
  const tree = parseMarkdown(markdown);
  visit(tree, 'heading', (heading: Heading) => {
    const text = nodeText(heading);
    const id = slugger.slug(text);
    if (heading.depth >= shallowest && heading.depth <= deepest) {
      entries.push({ depth: heading.depth, id, text });
    }
  });
  const definitions: FootnoteDefinition[] = [];
  visit(tree, 'footnoteDefinition', (definition: FootnoteDefinition) => {
    definitions.push(definition);
  });
  if (definitions.length > 0) {
    entries.push({ depth: shallowest, ...footnotesHeading });
  }

  return entries;
}

import { toString as nodeText } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';
import type { FootnoteDefinition, FootnoteReference, Link } from 'mdast';

import { parseMarkdown } from './analyse';
import type { Bibliography } from './bibliography';

/** The heading the renderer puts above a document's footnotes, and the id it gives it, which the outline lists like any heading the reader can jump to. */
export const footnotesHeading = { id: 'footnote-label', text: 'References' } as const;

export interface FootnoteProblem {
  readonly message: string;
}

const yearPattern = /\b(?:1[5-9]|20)\d{2}\b/;
const quotedTitle = /"[^"]{3,}"/;
const onlineMarker = /\[Online\]\.\s*Available:/;
const archiveHost = /web\.archive\.org|archive\.org\/wayback|archive\.ph/;
const address = /https?:\/\/[^\s)>\]]+/g;

/**
 * Checks that a document's citations are IEEE-shaped GFM footnotes: every reference has a definition, every definition is cited, and each definition carries a year (locally or cross-populated from the bibliography), a title (quoted for an article or italic for a book) and, when it points at the web, an `[Online]. Available:` marker and an archive snapshot.
 * @param markdown - A document body (after bibliography expansion when rendered).
 * @param bibliography - Optional merged bibliography so cross-populated dates satisfy the year check.
 * @returns The problems, none when every citation is sound. Numbering needs no check: references are numbered in order of first use.
 */
export function checkFootnotes(markdown: string, bibliography?: Bibliography): readonly FootnoteProblem[] {
  const tree = parseMarkdown(markdown);
  const cited = new Set<string>();
  const defined = new Map<string, FootnoteDefinition>();
  visit(tree, 'footnoteReference', (node: FootnoteReference) => {
    cited.add(node.identifier);
  });
  /* The parser reads a reference with no definition as plain text, so the source is searched for those, outside code. */
  const prose = markdown.replaceAll(/^(```|~~~)[\s\S]*?^\1/gm, '').replaceAll(/`[^`\n]*`/g, '');
  for (const match of prose.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) {
    if (match[1] !== undefined) {
      cited.add(match[1].toLowerCase());
    }
  }
  visit(tree, 'footnoteDefinition', (node: FootnoteDefinition) => {
    defined.set(node.identifier, node);
  });
  const problems: FootnoteProblem[] = [];
  for (const id of cited) {
    if (!defined.has(id)) {
      problems.push({ message: `[^${id}] has no definition` });
    }
  }
  for (const [id, definition] of defined) {
    if (!cited.has(id)) {
      problems.push({ message: `[^${id}] is defined but never cited` });
      continue;
    }
    const links: string[] = [];
    visit(definition, 'link', (link: Link) => {
      links.push(link.url);
    });
    const text = nodeText(definition);
    const urls = [...links, ...(text.match(address) ?? [])];
    const italics: string[] = [];
    visit(definition, 'emphasis', (emphasis) => {
      italics.push(nodeText(emphasis));
    });
    const hasYear = yearPattern.test(text) || bibliography?.publicById.get(id)?.issued !== undefined;
    if (!hasYear) {
      problems.push({ message: `[^${id}] has no year` });
    }
    if (!quotedTitle.test(text) && italics.length === 0) {
      problems.push({ message: `[^${id}] has no title: quote an article title or italicise a book or venue title` });
    }
    if (urls.length > 0 && !onlineMarker.test(text)) {
      problems.push({ message: `[^${id}] points at the web but lacks "[Online]. Available:" before the address` });
    }
    if (urls.some((url) => !archiveHost.test(url)) && !urls.some((url) => archiveHost.test(url))) {
      problems.push({ message: `[^${id}] has no archive snapshot of its web address` });
    }
  }

  return problems;
}

/**
 * Renders footnote problems for a build error.
 * @param problems - The problems from {@link checkFootnotes}.
 * @returns One line per problem.
 */
export function formatFootnoteProblems(problems: readonly FootnoteProblem[]): string {
  return problems.map((problem) => problem.message).join('; ');
}

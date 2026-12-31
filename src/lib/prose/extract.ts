/* Turns a markdown file into the prose the checker reads: the title and description from its front matter, and the text of its paragraphs, list items, footnotes and headings, each character mapped back to its line and column in the file. Everything that is not the author's own prose is left out (see `extractProse`). */

import matter from 'gray-matter';
import type { Nodes, PhrasingContent, RootContent } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import { unified } from 'unified';

/** Stands in for an excluded inline span (code, maths, an image, a bare URL, inline HTML, an emoji shortcode): it is one word to the length metrics and no word to any other rule. */
export const placeholder = '\uFFFC';

/** `title` is the front-matter title or a level-one heading; `heading` is a section heading (level two and below). */
export type SegmentKind = 'description' | 'heading' | 'paragraph' | 'title';

/** One run of prose: a paragraph, heading, title or description. */
export interface Segment {
  readonly kind: SegmentKind;
  readonly text: string;
  /** The 1-based line of each character of `text` in the file. */
  readonly lines: readonly number[];
  /** The 1-based column of each character of `text` in the file. */
  readonly columns: readonly number[];
  /** Whether each character of `text` is inside a quotation (see `quotedMask`). */
  readonly quoted: readonly boolean[];
}

export interface ProseDocument {
  readonly path: string;
  readonly segments: readonly Segment[];
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const frontMatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n/u;
const emojiShortcode = /:[a-z0-9_+-]+:/gu;
const bareFootnoteMarker = /\[\^[A-Za-z0-9_-]+\](?!:)/gu;
const webAddress = /^https?:\/\//u;

/**
 * Marks the characters inside double quotation marks. A pair of straight `"` marks, or an opening curly mark (U+201C) and the next closing one (U+201D), encloses a quotation: someone else's words, a cited title or a term the author is mentioning rather than using, so the spelling, Americanism and ban-list rules skip it. Single quotation marks are not used, since they cannot be told apart from apostrophes.
 * @param text - The text of one segment.
 * @returns For each character, whether it lies between an opening and a closing mark (the marks themselves are not quoted).
 */
export function quotedMask(text: string): readonly boolean[] {
  const mask = Array.from({ length: text.length }, () => false);
  let open: number | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (open === undefined && (char === '"' || char === '\u201C')) {
      open = index;
    } else if (open !== undefined && (char === '"' || char === '\u201D')) {
      for (let inside = open + 1; inside < index; inside += 1) {
        mask[inside] = true;
      }
      open = undefined;
    }
  }

  return mask;
}

class SegmentBuilder {
  private text = '';

  private readonly offsets: number[] = [];

  public constructor(private readonly kind: SegmentKind) {}

  public add(value: string, start: number, end: number): void {
    /* A text node's value is its source without escapes and entities, so it can be shorter than its span; characters past the span keep the span's last offset. */
    for (let index = 0; index < value.length; index += 1) {
      this.offsets.push(Math.min(start + index, Math.max(start, end - 1)));
    }
    this.text += value;
  }

  public build(locate: (offset: number) => readonly [number, number]): Segment | undefined {
    if (this.text.trim() === '') {
      return undefined;
    }
    const located = this.offsets.map(locate);

    return { columns: located.map(([, column]) => column), kind: this.kind, lines: located.map(([line]) => line), quoted: quotedMask(this.text), text: this.text };
  }
}

function startOf(node: Nodes): number {
  return node.position?.start.offset ?? 0;
}

function endOf(node: Nodes): number {
  return node.position?.end.offset ?? startOf(node);
}

function isBareAddress(node: PhrasingContent & { readonly type: 'link' }): boolean {
  const [only] = node.children;

  return node.children.length === 1 && only?.type === 'text' && (only.value === node.url || webAddress.test(only.value) || `mailto:${only.value}` === node.url);
}

function addPhrasing(builder: SegmentBuilder, nodes: readonly PhrasingContent[]): void {
  for (const node of nodes) {
    switch (node.type) {
      case 'text': {
        const cleaned = node.value.replaceAll(bareFootnoteMarker, '');
        let last = 0;
        for (const match of cleaned.matchAll(emojiShortcode)) {
          builder.add(cleaned.slice(last, match.index), startOf(node) + last, endOf(node));
          builder.add(placeholder, startOf(node) + match.index, endOf(node));
          last = match.index + match[0].length;
        }
        builder.add(cleaned.slice(last), startOf(node) + last, endOf(node));
        break;
      }
      case 'emphasis':
      case 'strong':
      case 'delete':
      case 'linkReference':
        addPhrasing(builder, node.children);
        break;
      case 'link':
        if (isBareAddress(node)) {
          builder.add(placeholder, startOf(node), endOf(node));
        } else {
          addPhrasing(builder, node.children);
        }
        break;
      case 'break':
        builder.add(' ', startOf(node), endOf(node));
        break;
      case 'footnoteReference':
        break;
      case 'inlineCode':
      case 'inlineMath':
      case 'image':
      case 'imageReference':
      case 'html':
        builder.add(placeholder, startOf(node), endOf(node));
        break;
    }
  }
}

function blockSegments(nodes: readonly RootContent[], locate: (offset: number) => readonly [number, number], title: string | undefined): readonly Segment[] {
  return nodes.flatMap((node): readonly Segment[] => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      /* A level-one heading is a title; the one that repeats the front-matter title is read once, from the front matter. */
      const builder = new SegmentBuilder(node.type === 'heading' && node.depth === 1 ? 'title' : node.type);
      addPhrasing(builder, node.children);
      const built = builder.build(locate);

      return built === undefined || (built.kind === 'title' && built.text === title) ? [] : [built];
    }
    if (node.type === 'list' || node.type === 'listItem' || node.type === 'footnoteDefinition') {
      return blockSegments(node.children, locate, title);
    }

    /* Block quotes (quoted words), tables (data), code, maths, HTML, link definitions and thematic breaks are not the author's prose. */
    return [];
  });
}

function lineLocator(text: string): (offset: number) => readonly [number, number] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      starts.push(index + 1);
    }
  }

  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return [low + 1, offset - (starts[low] ?? 0) + 1];
  };
}

function frontMatterSegment(kind: 'description' | 'title', value: unknown, block: string, locate: (offset: number) => readonly [number, number]): readonly Segment[] {
  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }
  const key = new RegExp(`^${kind}:[ \\t]*['"]?`, 'mu').exec(block);
  const start = key === null ? 0 : key.index + key[0].length;
  const builder = new SegmentBuilder(kind);
  builder.add(value, start, start + value.length);
  const built = builder.build(locate);

  return built === undefined ? [] : [built];
}

/**
 * Extracts the prose of a markdown file. A level-one heading that repeats the front-matter title is read once. Left out: the front matter except `title` and `description`, fenced and indented code, inline code, maths, HTML blocks and inline HTML (the cast and model embeds among them), images, link targets and link definitions, bare URLs and autolinks (a link whose text is its own address), footnote references, emoji shortcodes, block quotes and tables. The text of a link and the text of a footnote definition are prose; a URL in a footnote is a link target and is left out with the rest.
 * @param path - The repo-relative path, kept on the result.
 * @param source - The whole file.
 * @returns The document's segments in file order, title and description first.
 */
export function extractProse(path: string, source: string): ProseDocument {
  const block = frontMatter.exec(source)?.[0] ?? '';
  /* Blanking the front matter, newlines kept, makes the parser's offsets offsets into the whole file. */
  const body = block.replace(/[^\n]/gu, ' ') + source.slice(block.length);
  const locate = lineLocator(source);
  const data: Record<string, unknown> = block === '' ? {} : matter(source).data;
  const tree = parser.parse(body);

  return {
    path,
    segments: [...frontMatterSegment('title', data.title, block, locate), ...frontMatterSegment('description', data.description, block, locate), ...blockSegments(tree.children, locate, typeof data.title === 'string' ? data.title : undefined)],
  };
}

import { existsSync } from 'node:fs';
import { posix } from 'node:path';

import { defaultSchema } from 'rehype-sanitize';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeKatex from 'rehype-katex';
import rehypePrettyCode from 'rehype-pretty-code';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import rehypeStringify from 'rehype-stringify';
import remarkAlert from 'remark-github-blockquote-alert';
import remarkGemoji from 'remark-gemoji';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { toString as nodeText } from 'mdast-util-to-string';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { Element, Root } from 'hast';
import type { Root as MdastRoot } from 'mdast';

import { expandBibliographyMarkdown } from './bibliography';
import type { Bibliography } from './bibliography';
import { formatDisplayDate } from './citations';
import type { Model } from './model';
import { locate } from './paths';
import type { Publication } from './schema';
import { extractCharts } from './widgets/directive';
import { extractDiagrams } from './widgets/diagram';
import { isPhotoLink, photoImageAttributes, resolvePhoto } from './widgets/photo';
import { checkRaster } from './widgets/raster';
import { driveVideoElement, driveVideoId } from './widgets/video';
import { checkFootnotes, footnotesHeading, formatFootnoteProblems } from './footnotes';
import { sectionAnchorPrefix } from './section-anchor';
import { captureDate } from './wayback';

/* GitHub's sanitiser allowlist (rehype-sanitize's default) plus the attributes the alert and footnote plugins emit. */
const schema: typeof defaultSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'className'],
    figure: ['dataChart'],
  },
  /* remark-rehype already prefixes footnote ids and the links to them with `user-content-`; prefixing again in the sanitiser would leave every back-link pointing at an id that does not exist. */
  clobberPrefix: '',
  tagNames: [...(defaultSchema.tagNames ?? []), 'figure'],
};

/* A topic's title is shown in title case, whatever case its own page wrote, so the heading that repeats it is matched without regard to case or spacing. */
function sameTitle(heading: string, title: string): boolean {
  const normal = (text: string): string => text.replaceAll(/\s+/g, ' ').trim().toLowerCase();

  return normal(heading) === normal(title);
}

function dropRepeatedTitle(options: { readonly title?: string }): (tree: MdastRoot) => void {
  return (tree) => {
    const first = tree.children[0];
    if (options.title !== undefined && first?.type === 'heading' && first.depth === 1 && sameTitle(nodeText(first), options.title)) {
      tree.children.shift();
    }
  };
}

/** The properties that give a section the id a link to its heading goes to, where the heading has an id. */
function sectionId(heading: Element | undefined): Element['properties'] {
  const id = heading?.properties.id;

  return typeof id === 'string' ? { id: `${sectionAnchorPrefix}${id}` } : {};
}

/* A sticky heading stops at the end of its containing block. Give each one its own block so a short heading can replace every line of a longer one. The references already have their own section. Each section also takes an id of its own from its heading's (see `sectionAnchorPrefix`). */
function boundStickyHeadings(): (tree: Root) => Root {
  return (tree) => {
    const blocks: Root['children'] = [];
    let section: Element | undefined;
    for (const child of tree.children) {
      if (child.type === 'element' && /^h[2-4]$/.test(child.tagName)) {
        section = { children: [], properties: { dataHeadingSection: '', ...sectionId(child) }, tagName: 'div', type: 'element' };
        blocks.push(section);
      } else if (child.type === 'element' && child.properties.dataFootnotes !== undefined) {
        section = undefined;
        const heading = child.children.find((inner): inner is Element => inner.type === 'element' && inner.tagName === 'h2');
        blocks.push({ ...child, properties: { ...child.properties, ...sectionId(heading) } });
        continue;
      }
      if (section === undefined || child.type === 'doctype') {
        blocks.push(child);
      } else {
        section.children.push(child);
      }
    }

    return { ...tree, children: blocks };
  };
}

/* A reference writes its snapshot address out in full, which reads well on github.com but buries the reference under a second copy of the source address. On the site the address stays the link's target and the text names the archive and the day of the capture. A link with words of its own keeps them. */
function shortenArchiveAddresses(): (tree: Root) => void {
  return (tree) => {
    visit(tree, 'element', (section: Element) => {
      if (section.properties.dataFootnotes === undefined) {
        return;
      }
      visit(section, 'element', (node: Element) => {
        const date = node.tagName === 'a' ? captureDate(nodeText(node)) : undefined;
        if (date !== undefined) {
          node.children.splice(0, node.children.length, { type: 'text', value: `Wayback Machine, ${formatDisplayDate(date)}` });
        }
      });
    });
  };
}

/* A separate drawing can reflow a chart's labels before the column gets too narrow. The Markdown image remains the fallback and carries the description for both layouts. */
function responsiveGraphic(asset: string, image: Element): Element {
  const narrow = asset.replace(/\.svg$/, '.narrow.svg');
  if (narrow === asset || !existsSync(posix.join(process.env.SITE_ROOT ?? process.cwd(), narrow))) {
    return image;
  }
  const source: Element = {
    children: [],
    properties: { media: '(max-width: 32rem)', srcSet: narrow.slice('public'.length) },
    tagName: 'source',
    type: 'element',
  };

  return { children: [source, image], properties: {}, tagName: 'picture', type: 'element' };
}

function rewriteLinks(options: { readonly model: Model; readonly path: string }): (tree: Root) => void {
  const byPath = new Map(options.model.docs.map((d) => [d.path, d.url]));

  return (tree) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      /* Unified transformers rewrite the tree in place by contract, so the properties object is the working copy. */
      const properties = node.properties;
      /* A relative image link works in the repository. Next serves public assets from the site root. */
      if (node.tagName === 'img' && typeof properties.src === 'string') {
        const asset = posix.join(posix.dirname(options.path), properties.src);
        if (asset.startsWith('public/graphics/') && index !== undefined && parent !== undefined) {
          properties.src = asset.slice('public'.length);
          parent.children.splice(index, 1, responsiveGraphic(asset, node));
        }
      }
      const href = properties.href;
      if (node.tagName !== 'a' || typeof href !== 'string' || /^[a-z][a-z0-9+.-]*:|^[/#]/i.test(href)) {
        return;
      }
      const [pathPart = '', fragment] = href.split('#', 2);
      const joined = posix.normalize(posix.join(posix.dirname(options.path), pathPart));
      const url = byPath.get(joined) ?? locate(joined)?.url;
      if (url !== undefined) {
        properties.href = fragment === undefined ? url : `${url}#${fragment}`;
      }
    });
  };
}

/* Replaces the Google Photos link an image points at with the picture it names, sized for the screen and with its dimensions, read from the shared page when the build meets it. After sanitising, so the allowlist never sees the attributes it adds. A link that does not resolve fails the build. */
function embedPhotos(options: { readonly path: string }): (tree: Root) => Promise<void> {
  return async (tree) => {
    const images: Element[] = [];
    visit(tree, 'element', (node: Element) => {
      const src = node.properties.src;
      if (node.tagName === 'img' && typeof src === 'string' && isPhotoLink(src)) {
        images.push(node);
      }
    });
    await Promise.all(
      images.map(async (node) => {
        const properties = node.properties;
        const embed = await resolvePhoto(String(properties.src)).catch((error: unknown) => {
          throw new Error(`${options.path}: ${error instanceof Error ? error.message : String(error)}`);
        });
        const alt = properties.alt;
        /* Unified transformers rewrite the tree in place by contract, so the properties object is the working copy. */
        for (const [name, value] of Object.entries(photoImageAttributes(embed, typeof alt === 'string' ? alt : ''))) {
          properties[name] = value;
        }
      }),
    );
  };
}

/* Replaces a paragraph holding only a Drive file link with the embedded player, after sanitising so the allowlist never sees the frame. A link inside running prose stays a link. */
function embedDriveVideos(): (tree: Root) => void {
  return (tree) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      const [only, ...rest] = node.children;
      if (node.tagName !== 'p' || parent === undefined || index === undefined || only?.type !== 'element' || only.tagName !== 'a' || rest.length > 0) {
        return;
      }
      const href = only.properties.href;
      const id = typeof href === 'string' ? driveVideoId(href) : undefined;
      if (id !== undefined) {
        parent.children.splice(index, 1, driveVideoElement(id, nodeText(only)));
      }
    });
  };
}

export interface RenderInput {
  /* Optional merged bibliography used to expand `[^id]` and `[text][id]` citations. */
  readonly bibliography?: Bibliography;
  /* The page title, shown by the page itself; a leading `# heading` in the body that repeats it is dropped on the site so it is not shown twice. */
  readonly title?: string;
  /* Markdown source of the document body. */
  readonly body: string;
  /* The content model, used to map content links to site URLs. */
  readonly model: Model;
  /* Repo-relative path of the document, against which its relative links resolve. */
  readonly path: string;
  /* Publication state of the document so published pages only read public bibliography entries. */
  readonly published?: Publication;
}

/**
 * Renders a document body to sanitised HTML with GitHub-flavoured markdown, alerts, emoji, TeX math and highlighted code.
 * @param input - The body, its path and the model.
 * @returns HTML for the article body.
 */
export async function renderBody(input: RenderInput): Promise<string> {
  const expanded = input.bibliography === undefined ? input.body : expandBibliographyMarkdown(input.body, input.bibliography, input.published ?? true);
  /* A raster image is a last resort: at most one per document, justified and with alt text, or the build fails. */
  const rasterProblems = checkRaster(expanded);
  if (rasterProblems.length > 0) {
    throw new Error(`${input.path}: ${rasterProblems.map((problem) => problem.message).join('; ')}`);
  }
  const footnoteProblems = checkFootnotes(expanded, input.bibliography);
  if (footnoteProblems.length > 0) {
    throw new Error(`${input.path}: ${formatFootnoteProblems(footnoteProblems)}`);
  }
  const drawnCharts = extractCharts({ body: expanded, path: input.path, root: process.env.SITE_ROOT ?? process.cwd() });
  /* Mermaid fences are drawn in the same numbering as chart figures, after them. */
  const diagrams = extractDiagrams(drawnCharts.markdown, drawnCharts.html.length);
  const charts = { html: [...drawnCharts.html, ...diagrams.html], markdown: diagrams.markdown };
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(dropRepeatedTitle, { ...(input.title === undefined ? {} : { title: input.title }) })
    .use(remarkMath)
    .use(remarkAlert)
    .use(remarkGemoji)
    .use(remarkRehype, { allowDangerousHtml: true, footnoteLabel: footnotesHeading.text, footnoteLabelProperties: {}, footnoteLabelTagName: 'h2' })
    .use(rehypeRaw)
    .use(rehypeSanitize, schema)
    .use(rehypeSlug)
    /* Every heading is a link to itself, added after sanitising so the allowlist never sees it. */
    .use(rehypeAutolinkHeadings, { behavior: 'wrap' })
    .use(shortenArchiveAddresses)
    .use(rewriteLinks, { model: input.model, path: input.path })
    .use(embedPhotos, { path: input.path })
    .use(embedDriveVideos)
    .use(rehypeKatex, { strict: true, throwOnError: true })
    .use(rehypePrettyCode, { theme: { dark: 'github-dark', light: 'github-light' } })
    .use(boundStickyHeadings)
    .use(rehypeStringify)
    .process(charts.markdown);
  /* rehype-katex records a failed formula as a message and renders an error span, so a build must treat any such message as a failure. */
  const failures = file.messages.filter((message) => message.source === 'rehype-katex');
  if (failures.length > 0) {
    throw new Error(`${input.path}: ${failures.map((message) => message.reason).join('; ')}`);
  }

  return String(file).replaceAll(/<figure data-chart="(\d+)"><\/figure>/g, (_match, index: string) => charts.html[Number(index)] ?? '');
}

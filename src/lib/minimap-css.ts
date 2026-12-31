import rehypeParse from 'rehype-parse';
import rehypeStringify from 'rehype-stringify';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import type { Element, Root, RootContent } from 'hast';

import { labelLines } from './minimap-label';
import type { OutlineEntry } from './trail';

/** What the CSS minimap draws for one place in the article, in document order: a block of text, a list, a picture or a table, or a heading of the outline. Each is named by an anchor on its element in the copy, so the minimap can draw it at that element's own place with no measurement. */
export type MinimapItem =
  | { readonly anchor: string; readonly kind: 'block' }
  /* `section` is the id of the section the heading opens, which its bar links to. A heading inside another block opens none. */
  | { readonly anchor: string; readonly entry: OutlineEntry; readonly kind: 'heading'; readonly section?: string };

/** An item that is a heading of the outline. */
type HeadingItem = Extract<MinimapItem, { readonly kind: 'heading' }>;

/**
 * The items that are headings, in order.
 * @param items - The items of the minimap, in order.
 * @returns The heading items.
 */
export function headingItems(items: readonly MinimapItem[]): readonly HeadingItem[] {
  return items.flatMap((item) => (item.kind === 'heading' ? [item] : []));
}

/** The result of preparing an article body for the CSS minimap. */
interface MinimapDrawing {
  /** The copy of the body to lay out invisibly at the article's width: ids renamed so they never clash with the real ones, pictures lazy, frames emptied, and every item named as an anchor. The markup is not made unreachable here: the component marks the whole copy inert, which no list of tags could do as completely. */
  readonly html: string;
  /** The items to draw, in the order they stand in the article. */
  readonly items: readonly MinimapItem[];
}

const headingTags: ReadonlySet<string> = new Set(['h2', 'h3', 'h4']);

/**
 * The name of the anchor on an item of the copy, which the item drawn for it is placed by.
 * @param index - The item's place among the items.
 * @returns A dashed identifier, usable as an anchor name.
 */
function itemAnchor(index: number): string {
  return `--minimap-item-${String(index)}`;
}

/** Whether an element only holds a run of the article's items: a heading's section, or the references. */
function isWrapper(element: Element): boolean {
  return element.properties.dataHeadingSection !== undefined || element.properties.dataFootnotes !== undefined;
}

/** Gives an element an anchor name, keeping any style it already has. */
function name(element: Element, anchor: string): void {
  /* The copy's tree is edited in place, as the renderer edits its own in `render.ts`: the properties of a hast element are plain data, held in a local so that the edit is one assignment to it. */
  const properties = element.properties;
  const { style } = properties;
  const declaration = `anchor-name: ${anchor}`;
  const kept = typeof style === 'string' ? style.trim().replace(/;$/u, '') : '';
  properties.style = kept === '' ? declaration : `${kept}; ${declaration}`;
}

/**
 * Whether a script is one the browser runs: one with no type, or a JavaScript one. A script of any other type only carries data, such as a recording's timeline.
 * @param element - A script element.
 * @returns Whether it runs.
 */
function runs(element: Element): boolean {
  const { type } = element.properties;

  return typeof type !== 'string' || type === '' || type === 'module' || type === 'text/javascript';
}

/** What holds a run of nodes: see `collect`. */
interface Within {
  readonly headingsOnly: boolean;
  readonly section: string | undefined;
}

/**
 * Walks the children of the body, or of a section of it, naming each item and listing it. A heading of level 2 to 4 is an item where the outline lists it and is otherwise left out, a section is walked into, a script is nothing, and anything else, a deeper heading included, is a block. The reference list inside the references is left out, since the copy does not draw it.
 * @param nodes - The children to walk.
 * @param within - What holds the nodes: whether only the headings in them are items, as in the references, and the id of the section they are the children of, where they are.
 * @param entries - The outline's entries by heading id.
 * @param before - How many items stand before these nodes, which gives each item's anchor its number.
 * @returns The items in these nodes, in order.
 */
function collect(nodes: readonly RootContent[], within: Within, entries: ReadonlyMap<string, OutlineEntry>, before: number): readonly MinimapItem[] {
  const { headingsOnly, section } = within;
  const items: MinimapItem[] = [];
  for (const node of nodes) {
    if (node.type !== 'element' || node.tagName === 'script') {
      continue;
    }
    const anchor = itemAnchor(before + items.length);
    if (headingTags.has(node.tagName)) {
      const { id } = node.properties;
      const entry = typeof id === 'string' ? entries.get(id) : undefined;
      if (entry !== undefined) {
        name(node, anchor);
        items.push({ anchor, entry, kind: 'heading', ...(section === undefined ? {} : { section }) });
      }
    } else if (isWrapper(node)) {
      const { id } = node.properties;
      items.push(...collect(node.children, { headingsOnly: headingsOnly || node.properties.dataFootnotes !== undefined, section: typeof id === 'string' ? id : undefined }, entries, before + items.length));
    } else if (!headingsOnly) {
      name(node, anchor);
      items.push({ anchor, kind: 'block' });
      /* A heading quoted or listed inside a block is in the outline like any other, so it has a bar of its own after the block's. */
      visit(node, 'element', (inner) => {
        const { id } = inner.properties;
        const entry = headingTags.has(inner.tagName) && typeof id === 'string' ? entries.get(id) : undefined;
        if (inner !== node && entry !== undefined) {
          const innerAnchor = itemAnchor(before + items.length);
          name(inner, innerAnchor);
          items.push({ anchor: innerAnchor, entry, kind: 'heading' });
        }
      });
    }
  }

  return items;
}

/** What every id of the copy is renamed with, so none clashes with the id of the same element in the real body. */
const copyIdPrefix = 'minimap-copy-';

/** The properties whose value is a list of ids. */
const idListProperties: readonly string[] = ['ariaDescribedBy', 'ariaLabelledBy'];

/**
 * Renames every id of the copy, and what refers to one: the selectors of a style, a `#fragment` link, a `url(#fragment)` and the ids of an aria list. An id is renamed rather than dropped because a figure's own style may be keyed on it, as a diagram's is to show the one of its two drawings that fits: without the id the rule matches nothing and the copy lays out both drawings, taller than the body it stands for.
 * @param tree - The parsed body, changed in place.
 */
function renameIds(tree: Root): void {
  const ids = new Set<string>();
  visit(tree, 'element', (element) => {
    if (typeof element.properties.id === 'string') {
      ids.add(element.properties.id);
    }
  });
  if (ids.size === 0) {
    return;
  }
  const names = [...ids]
    .map((id) => id.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`))
    .join('|');
  const inStyle = new RegExp(`#(${names})(?![\\w-])`, 'gu');
  const inValue = new RegExp(`(^|url\\()#(${names})(?![\\w-])`, 'gu');
  const renamed = (id: string): string => `${copyIdPrefix}${id}`;

  visit(tree, 'element', (element) => {
    const properties = element.properties;
    for (const [property, value] of Object.entries(properties)) {
      if (property === 'id' && typeof value === 'string') {
        properties.id = renamed(value);
      } else if (idListProperties.includes(property)) {
        const list = (Array.isArray(value) ? value : [value]).flatMap((entry) => (typeof entry === 'string' ? entry.split(/\s+/u) : []));
        properties[property] = list.map((id) => (ids.has(id) ? renamed(id) : id));
      } else if (typeof value === 'string') {
        properties[property] = value.replaceAll(inValue, (_match, lead: string, id: string) => `${lead}#${renamed(id)}`);
      }
    }
    if (element.tagName === 'style') {
      for (const child of element.children) {
        if (child.type === 'text') {
          child.value = child.value.replaceAll(inStyle, (_match, id: string) => `#${renamed(id)}`);
        }
      }
    }
  });
}

/**
 * Prepares the rendered article body for the CSS minimap. The body is parsed, its items found and named, and a copy returned with its ids renamed and its scripts stopped from running; the items are returned beside it for the minimap to draw.
 * @param html - The rendered article body.
 * @param outline - The article's navigable headings in document order.
 * @returns The copy to lay out and the items to draw.
 */
export function minimapDrawing(html: string, outline: readonly OutlineEntry[]): MinimapDrawing {
  const tree = unified().use(rehypeParse, { fragment: true }).parse(html);
  const items = collect(tree.children, { headingsOnly: false, section: undefined }, new Map(outline.map((entry) => [entry.id, entry])), 0);
  renameIds(tree);
  visit(tree, 'element', (element) => {
    const properties = element.properties;
    if (element.tagName === 'img') {
      properties.loading = 'lazy';
    }
    if (element.tagName === 'script' && runs(element)) {
      /* The copy stands before the article, so a script left to run would set up the copy's figures, and the article's own run would then set them up again. The article's run sets up both alike. The element stays, so the figure before it is no more the last of its section than in the article. */
      properties.type = 'text/plain';
    }
    if (element.tagName === 'iframe') {
      /* A frame is only a box of the right size here: without a source it loads nothing, so no second player is started. */
      Reflect.deleteProperty(properties, 'src');
    }
  });

  return { html: unified().use(rehypeStringify).stringify(tree), items };
}

/** The custom properties `itemPlaces` writes: for an item or a label, its number among the headings and how many label lines stand above it, for a heading's item and label also how many lines it runs to, for a label also whether its heading's bar has keyboard focus, and for the group, the number among the headings of the item pointed at and how many lines all the labels run to. */
export interface ItemPlaceNames {
  /** How many lines the labels of the headings before an item, or before a label's heading, run to together: what it is moved down by while the strip is open. */
  readonly before: string;
  /** 1 on the label of the heading whose bar has keyboard focus. */
  readonly focused: string;
  /** The group's copy of the number, among the headings, of the item pointed at. */
  readonly hotPlace: string;
  /** How many lines all the headings' labels run to together. */
  readonly lines: string;
  /** How many lines a label runs to in its width, on the label and on its heading's item. */
  readonly own: string;
  /** An item's, or a label's, own number among the headings. */
  readonly place: string;
}

/** How many decimal places a heading number is written to: enough that the blocks of a long run are told apart. */
const numberDigits = 4;

/**
 * The style that tells each item of the minimap where it stands, and which item is pointed at, by the pointer or, where the pointer is on none, by keyboard focus, so a stylesheet can time and size what an item does by how far it is from the pointer: `abs(place - hotPlace)` is how many headings away it is. A heading's number is its count among the headings, and the blocks between two headings have numbers evenly spaced between theirs, so a size that follows the number changes by a little at each item and has no step at a heading. Each item is also told how many label lines stand above it, so the stylesheet can make room for the labels by moving it down. Each heading's label takes its heading's number, points at its heading when the pointer is on it, and is flagged while its heading's bar has keyboard focus. The labels are addressed by position, as the children of the group after all the items, so the markup must render them there, in the order of `headingItems`, followed by one slice of the tint over the part in view for each item, in the items' order. The number of lines of all the labels is given to the group's parent, which the squash that makes room for them is on.
 * @param items - The items of the minimap, in order.
 * @param group - The selector of the group of items.
 * @param names - The custom properties to write.
 * @returns The stylesheet text.
 */
export function itemPlaces(items: readonly MinimapItem[], group: string, names: ItemPlaceNames): string {
  const numbers = headingNumbers(items);
  const headings = headingItems(items);
  const nth = (index: number): string => `:nth-child(${String(index + 1)})`;
  /* The label of a heading is the child after all the items, at the heading's place among the headings. */
  const label = (heading: number): string => nth(items.length + heading);
  const counts = headings.map(({ entry }) => labelLines(entry.text));
  const linesOfFirst = (count: number): number => counts.slice(0, count).reduce((total, lines) => total + lines, 0);
  const above = items.map((_, index) => linesOfFirst(headingItems(items.slice(0, index)).length));
  /* A heading's item is as tall as its label while the strip is open, so it is told its lines as its label is. */
  const ownOf = (item: MinimapItem): string => (item.kind === 'heading' ? `; ${names.own}: ${String(labelLines(item.entry.text))}` : '');
  const itemRuleAt = (item: MinimapItem, index: number, child: number): string => `${group} > ${nth(child)} { ${names.place}: ${String(numbers[index])}; ${names.before}: ${String(above[index])}${ownOf(item)} }`;
  const places = [...items.map((item, index) => itemRuleAt(item, index, index)), ...counts.map((own, heading) => `${group} > ${label(heading)} { ${names.place}: ${String(heading)}; ${names.before}: ${String(linesOfFirst(heading))}; ${names.own}: ${String(own)} }`)];
  /* The tint of the part in view takes a slice for each item, after the labels, which is moved and swells as its item does. */
  const slices = items.map((item, index) => itemRuleAt(item, index, items.length + headings.length + index));
  const pointed = (selector: string, place: number): string => `${group}:has(> ${selector}) { ${names.hotPlace}: ${String(place)} }`;
  /* The rules that say which item is pointed at weigh the same, so the later ones win: the pointer's follow the keyboard's, and pointing at one item while another has focus moves the swell to it. */
  const byKeyboard = numbers.map((place, index) => pointed(`${nth(index)} :focus-visible`, place));
  const byPointer = [...numbers.map((place, index) => pointed(`${nth(index)}:hover`, place)), ...headings.map((_, heading) => pointed(`${label(heading)}:hover`, heading))];
  /* A label covers its heading's bar, and with it the bar's focus ring, so the label draws the ring. */
  const focus = headings.map((heading, index) => `${group}:has(> ${nth(items.indexOf(heading))} :focus-visible) > ${label(index)} { ${names.focused}: 1 }`);
  const lines = `:has(> ${group}) { ${names.lines}: ${String(linesOfFirst(counts.length))} }`;

  /* A tap leaves what it touched hovered, so the pointer's rules apply only where a pointer can hover. */
  return [lines, ...places, ...slices, ...byKeyboard, '@media (hover: hover) {', ...byPointer, '}', ...focus].join('\n');
}


/**
 * The number of each item among the headings: a heading's own count, and for the run of blocks between two headings numbers evenly spread between theirs, and for a run before the first heading or after the last numbers evenly spread over the whole step to the next whole number, as if a heading stood there.
 * @param items - The items of the minimap, in order.
 * @returns One number for each item, rounded to four decimal places.
 */
function headingNumbers(items: readonly MinimapItem[]): readonly number[] {
  const places: number[] = [];
  let headings = 0;
  let index = 0;
  while (index < items.length) {
    if (items[index]?.kind === 'heading') {
      places.push(headings);
      headings += 1;
      index += 1;
      continue;
    }
    let end = index;
    while (items[end]?.kind === 'block') {
      end += 1;
    }
    const run = end - index;
    for (let step = 1; step <= run; step += 1) {
      places.push(Number((headings - 1 + step / (run + 1)).toFixed(numberDigits)));
    }
    index = end;
  }

  return places;
}

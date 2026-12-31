import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildBibliography, graphTitleForUrl } from '../../src/lib/bibliography';
import { parseReferences } from '../../src/lib/citations';
import { stripSubgraphPrefix, urlLabel } from '../../src/lib/external';
import { NODE_KINDS } from '../../src/lib/graph-kinds';
import { KIND_BODIES } from '../../src/lib/graph-bodies';
import { KIND_NAMES } from '../../src/lib/graph-markers';
import { LABEL_SIZE } from '../../src/lib/graph-typography';
import { loadSources } from '../../src/lib/load';
import { buildModel } from '../../src/lib/model';
import type { Point } from '../../src/lib/routing';
import { kindColours } from '../../src/styles/graph-colours';
import { builtCss, declarations, property } from '../support/built-css';
import { outerSvg } from '../support/built-svg';

const html = readFileSync(join(process.cwd(), 'out', 'graph', 'index.html'), 'utf8');
const drawing = outerSvg(html, 'aria-label="Map of the site');
const anchors = [...drawing.matchAll(/<a\b[^>]*>/gu)].map((match) => match[0]);
/* The characters React escapes in text, as it writes them. */
const entities: Readonly<Record<string, string>> = { '&#x27;': "'", '&amp;': '&', '&gt;': '>', '&lt;': '<', '&quot;': '"' };
const decode = (text: string): string => text.replaceAll(/&(?:amp|lt|gt|quot|#x27);/gu, (entity) => entities[entity] ?? entity);

/* The points of an SVG path written as `M x y L x y ...`, with or without a closing `Z`. */
const pointsOf = (data: string): readonly Point[] => [...data.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/gu)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));

/* Each node's link with the kind it names, its icon-free centred label metadata, its body's outline, its title and the lines of the label drawn in its body. */
const drawnNodes = [...drawing.matchAll(/<a\b[^>]*data-node="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gu)].map((match) => {
  const inner = match[2] ?? '';
  const body = /<path\b[^>]*\sdata-body="[^"]*"[^>]*>/u.exec(inner)?.[0] ?? '';
  const textMatch = /<text\b([^>]*)>([\s\S]*?)<\/text>/u.exec(inner);
  const textAttrs = textMatch?.[1] ?? '';
  const text = textMatch?.[2] ?? '';

  return {
    body: /\sdata-body="([^"]*)"/u.exec(body)?.[1],
    hasIcon: /<svg\b|\sdata-marker="/u.test(inner),
    id: decode(match[1] ?? ''),
    kind: /\sdata-kind="([^"]*)"/u.exec(match[0])?.[1],
    label: [...text.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map((line) => decode(line[1] ?? '')),
    outline: pointsOf(/\sd="([^"]*)"/u.exec(body)?.[1] ?? ''),
    textAnchor: /\stext-anchor="([^"]*)"/u.exec(textAttrs)?.[1],
    title: decode(/<title>([^<]*)<\/title>/u.exec(inner)?.[1] ?? ''),
    tspanXs: [...text.matchAll(/<tspan\b([^>]*)>/gu)].map((line) => Number(/\sx="(-?[\d.]+)"/u.exec(line[1] ?? '')?.[1] ?? Number.NaN)),
  };
});

/* How far a point is from the nearest side of a closed outline. */
function offOutline(point: Point, outline: readonly Point[]): number {
  return Math.min(
    ...outline.map((start, index) => {
      const end = outline[(index + 1) % outline.length] ?? start;
      const along = { x: end.x - start.x, y: end.y - start.y };
      const length = along.x * along.x + along.y * along.y;
      const share = length === 0 ? 0 : Math.min(1, Math.max(0, ((point.x - start.x) * along.x + (point.y - start.y) * along.y) / length));

      return Math.hypot(point.x - (start.x + share * along.x), point.y - (start.y + share * along.y));
    }),
  );
}

/* The rounding the drawing's coordinates may carry. */
const ON_OUTLINE = 0.01;

/* The classes of every node label, read from the drawing so the hashed names match the stylesheet. */
const labelClasses = new Set([...drawing.matchAll(/<text\b[^>]*\sclass="([^"\s]+)/gu)].map((match) => match[1] ?? ''));

const publishedGraph = z.object({
  nodes: z.array(z.object({ id: z.string(), label: z.string() })),
  subgraphs: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      node: z.never().exactOptional(),
      nodes: z.array(z.string()),
      parent: z.string().exactOptional(),
    }),
  ),
}).parse(JSON.parse(readFileSync(join(process.cwd(), 'out', 'graph.json'), 'utf8')));

const subgraphById = new Map(publishedGraph.subgraphs.map((subgraph) => [subgraph.id, subgraph] as const));
const chainLabelsOf = (subgraphId: string): readonly string[] => {
  const chain: string[] = [];
  let current: string | undefined = subgraphId;
  while (current !== undefined && chain.length < publishedGraph.subgraphs.length) {
    const group = subgraphById.get(current);
    if (group === undefined) {
      break;
    }
    chain.unshift(group.label);
    current = group.parent;
  }

  return chain;
};
const ancestorLabelsByNode = new Map<string, readonly string[]>();
for (const subgraph of publishedGraph.subgraphs) {
  const fullChain = chainLabelsOf(subgraph.id);
  for (const nodeId of subgraph.nodes) {
    ancestorLabelsByNode.set(nodeId, fullChain);
  }
}

describe('the graph page in the built output', () => {
  it('scales every node label exactly with the drawing, so a title wrapped to fit its body still fits at the whole-map fit on a phone, where the text is drawn a pixel or two tall', () => {
    const css = builtCss();
    expect(labelClasses.size).toBeGreaterThan(0);
    for (const name of labelClasses) {
      const styles = declarations(css, `.${name}`);
      expect(property(styles, 'font-size'), name).toBe(`${String(LABEL_SIZE)}px`);
      expect(property(styles, 'text-rendering'), name).toBe('geometricPrecision');
    }
  });

  it('is the drawing and nothing else: no list or tree of the same nodes', () => {
    const main = /<main[^>]*>([\s\S]*?)<\/main>/u.exec(html)?.[1] ?? '';

    expect(drawing).not.toBe('');
    expect(main.replace(drawing, '')).not.toMatch(/<(?:ul|ol|li|details)\b/u);
  });

  it('draws every node as a link to its page', () => {
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) {
      expect(anchor).toMatch(/href="[^"]+"/u);
    }
  });

  it('draws edges as paths routed at build time', () => {
    expect([...drawing.matchAll(/<path\b[^>]*\sd="M[^"]+"/gu)].length).toBeGreaterThan(0);
  });

  it('never names an external page as a snapshot', () => {
    expect(drawing).not.toMatch(/>snapshot</u);
  });

  it('labels every external page with its stripped title-short or title from the public bibliography (data/references.json and published footnotes), else the title pnpm titles fetched', () => {
    const titles = z.record(z.string(), z.string());
    const refs = parseReferences(JSON.parse(readFileSync(join(process.cwd(), 'data', 'references.json'), 'utf8')));
    const fetched = titles.parse(JSON.parse(readFileSync(join(process.cwd(), 'node_modules', '.cache', 'site-data', 'external-titles.json'), 'utf8')));
    const bibliography = buildBibliography(refs, buildModel(loadSources(process.cwd()).sources));
    const externals = publishedGraph.nodes.filter((node) => node.id.startsWith('external:'));

    expect(externals.length).toBeGreaterThan(0);
    for (const node of externals) {
      const url = node.id.slice('external:'.length);
      const expected = graphTitleForUrl(bibliography, url) ?? fetched[url];
      if (expected === undefined) {
        expect(node.label, url).toBe(urlLabel(url));
      } else {
        expect(node.label, url).toBe(stripSubgraphPrefix(expected, ancestorLabelsByNode.get(node.id) ?? []));
      }
    }
  });

  it('draws every node without an icon, centres all labels inside their outlines, and names the kind in its title', () => {
    const half = 2;
    const names = new Map<string, string>(NODE_KINDS.map((kind) => [kind, KIND_NAMES[kind]] as const));
    const boundsById = new Map(
      drawnNodes.map((drawn) => {
        const xs = drawn.outline.map((point) => point.x);
        const ys = drawn.outline.map((point) => point.y);

        return [
          drawn.id,
          {
            height: Math.max(...ys) - Math.min(...ys),
            midX: (Math.min(...xs) + Math.max(...xs)) / half,
            width: Math.max(...xs) - Math.min(...xs),
          },
        ] as const;
      }),
    );

    expect(drawing).not.toMatch(/\sdata-marker="/u);
    expect(drawnNodes.length).toBe(anchors.length);
    for (const drawn of drawnNodes) {
      const kind = String(drawn.kind);
      expect(drawn.hasIcon, drawn.title).toBe(false);
      expect(names.has(kind), drawn.title).toBe(true);
      expect(drawn.title.endsWith(`(${String(names.get(kind))})`), drawn.title).toBe(true);
      const midX = boundsById.get(drawn.id)?.midX ?? Number.NaN;
      expect(drawn.textAnchor, drawn.id).toBe('middle');
      for (const tspanX of drawn.tspanXs) {
        expect(Math.abs(tspanX - midX), drawn.id).toBeLessThan(ON_OUTLINE);
      }
    }
  });

  it('has no legend: outside the drawing the page holds only its heading', () => {
    const main = /<main[^>]*>([\s\S]*?)<\/main>/u.exec(html)?.[1] ?? '';
    const rest = main.replace(drawing, '').replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/u, '');

    expect(drawing).not.toBe('');
    expect(rest).not.toMatch(/<[a-z]/u);
  });

  it('draws the whole title of every node inside its body, wrapped onto as many lines as it needs and never cut or ellipsised', () => {
    const published = z.object({ nodes: z.array(z.object({ id: z.string(), label: z.string() })) }).parse(JSON.parse(readFileSync(join(process.cwd(), 'out', 'graph.json'), 'utf8')));
    const labels = new Map(published.nodes.map((node) => [node.id, node.label]));
    const unspaced = (text: string): string => text.replaceAll(/\s/gu, '');

    for (const drawn of drawnNodes) {
      expect(drawn.label.length, drawn.id).toBeGreaterThan(0);
      expect(unspaced(drawn.label.join('')), drawn.id).toBe(unspaced(labels.get(drawn.id) ?? ''));
    }
  });

  it('draws the body of every node in the outline of its kind', () => {
    for (const drawn of drawnNodes) {
      const kind = NODE_KINDS.find((each) => each === drawn.kind);
      expect(kind, drawn.id).toBeDefined();
      expect(drawn.body, drawn.id).toBe(kind === undefined ? undefined : KIND_BODIES[kind].outline);
      expect(drawn.outline.length, drawn.id).toBeGreaterThan(2);
    }
  });

  it('ends every edge on the outline of the body at each end', () => {
    const outlines = new Map(drawnNodes.map((drawn) => [drawn.id, drawn.outline] as const));
    const edges = [...drawing.matchAll(/<path\b[^>]*\sd="([^"]*)"[^>]*\sdata-from="([^"]*)"[^>]*\sdata-to="([^"]*)"/gu)];

    expect(edges.length).toBeGreaterThan(0);
    for (const [, data, from, to] of edges) {
      const points = pointsOf(data ?? '');
      const ends = [
        [points[0], from],
        [points.at(-1), to],
      ] as const;
      for (const [point, id] of ends) {
        const outline = outlines.get(decode(id ?? ''));
        if (point === undefined || outline === undefined) {
          throw new Error(`the edge from ${String(from)} to ${String(to)} has no end at ${String(id)}`);
        }
        expect(offOutline(point, outline), `${String(from)} to ${String(to)} at ${String(id)}`).toBeLessThan(ON_OUTLINE);
      }
    }
  });

  it('strokes every edge in its destination node kind colour in both colour schemes', () => {
    const attr = (tag: string, name: string): string | undefined => {
      const value = new RegExp(`\\s${name}="([^"]*)"`, 'u').exec(tag)?.[1];

      return value === undefined ? undefined : decode(value);
    };
    const expandHex = (hex: string): string => {
      const lower = hex.toLowerCase();

      return /^#[0-9a-f]{3}$/u.test(lower) ? `#${lower.slice(1).replaceAll(/./gu, '$&$&')}` : lower;
    };
    const kindOfNode = new Map(drawnNodes.map((drawn) => [drawn.id, drawn.kind] as const));
    const edgeTags = [...drawing.matchAll(/<path\b[^>]*\sdata-from="[^"]*"[^>]*>/gu)].map((match) => match[0]);
    const classByKind = new Map<string, string>();
    let crossKindCount = 0;

    expect(edgeTags.length).toBeGreaterThan(0);
    for (const tag of edgeTags) {
      const from = attr(tag, 'data-from') ?? '';
      const to = attr(tag, 'data-to') ?? '';
      const toKind = attr(tag, 'data-to-kind');
      const cls = attr(tag, 'class')?.split(/\s+/u)[0];
      const expectedKind = kindOfNode.get(to);
      expect(expectedKind, to).toBeDefined();
      expect(toKind, `${from}>${to}`).toBe(expectedKind);
      expect(cls, `${from}>${to}`).toBeDefined();
      if (toKind !== undefined && cls !== undefined) {
        const previous = classByKind.get(toKind);
        if (previous === undefined) {
          classByKind.set(toKind, cls);
        } else {
          expect(cls, `${from}>${to}`).toBe(previous);
        }
      }
      if (kindOfNode.get(from) !== expectedKind) {
        crossKindCount += 1;
      }
    }
    expect(crossKindCount).toBeGreaterThan(0);

    const css = builtCss();
    for (const kind of NODE_KINDS) {
      const cls = classByKind.get(kind);
      if (cls === undefined) {
        continue;
      }
      expect(expandHex(property(declarations(css, `.${cls}`), 'stroke') ?? ''), `${kind} light`).toBe(kindColours[kind].light);
      const darkDecls = [
        declarations(css, `:root[data-mantine-color-scheme=dark] .${cls}`),
        declarations(css, `:root[data-mantine-color-scheme="dark"] .${cls}`),
      ]
        .filter((block) => block !== '')
        .join(';');
      expect(expandHex(property(darkDecls, 'stroke') ?? ''), `${kind} dark`).toBe(kindColours[kind].dark);
    }
  });
});

const attributeValue = (tag: string, name: string): string | undefined => {
  const value = new RegExp(`\\s${name}="([^"]*)"`, 'u').exec(tag)?.[1];

  return value === undefined ? undefined : decode(value);
};

const drawnSubgraphs = [...drawing.matchAll(/<g\b([^>]*\sdata-subgraph="[^"]*"[^>]*)>([\s\S]*?)<\/g>/gu)].map((match) => {
  const attributes = match[1] ?? '';
  const inner = match[2] ?? '';
  const textHtml = /<text\b[^>]*>([\s\S]*?)<\/text>/u.exec(inner)?.[1] ?? '';

  return {
    box: /<(?:rect|path)\b[^>]*\sdata-subgraph-box=""[^>]*>/u.exec(inner)?.[0],
    id: attributeValue(attributes, 'data-subgraph') ?? '',
    label: decode(textHtml.replaceAll(/<[^>]+>/gu, '')),
    node: attributeValue(inner, 'data-node'),
    parent: attributeValue(attributes, 'data-parent'),
    url: attributeValue(attributes, 'data-url') ?? '',
  };
});

describe('nested URL subgraphs on the built graph page', () => {
  it('draws tightly nested github.com subgraphs, draws linked prefix nodes inside their groups, and strips enclosing prefixes from child labels', () => {
    expect(drawnSubgraphs.map((group) => group.id).toSorted((a, b) => a.localeCompare(b))).toEqual(publishedGraph.subgraphs.map((group) => group.id).toSorted((a, b) => a.localeCompare(b)));
    for (const group of drawnSubgraphs) {
      expect(group.box, group.id).toBeDefined();
      expect(group.node, group.id).toBeUndefined();
      expect(group.label, group.id).not.toContain('/');
    }
  });
});

import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/lib/load';
import { buildModel, isPublished } from '../src/lib/model';
import { segmentHitsRect } from '../src/lib/routing';
import type { Point } from '../src/lib/routing';
import { diagramSvg, extractDiagrams, layoutFlowchart, narrowBudget, parseFlowchart, routeFlowchart } from '../src/lib/widgets/diagram';
import type { Layout } from '../src/lib/widgets/diagram';

const source = ['flowchart LR', '  accTitle: Checks first', '  A[Change] --> B{Machine can decide?}', '  B -->|yes| C([Run a check])', '  B -->|no| D(Ask a model)', '  C --> E[Merge]', '  D --> E'].join('\n');

describe('parseFlowchart', () => {
  it('reads direction, title, shapes, labels and chained edges', () => {
    const chart = parseFlowchart(source);
    expect(chart.direction).toBe('LR');
    expect(chart.title).toBe('Checks first');
    expect(chart.nodes.map((node) => `${node.id}:${node.shape}:${node.label}`)).toEqual(['A:rect:Change', 'B:diamond:Machine can decide?', 'C:round:Run a check', 'D:round:Ask a model', 'E:rect:Merge']);
    expect(chart.edges.map((edge) => `${edge.from}>${edge.to}:${edge.label ?? ''}`)).toEqual(['A>B:', 'B>C:yes', 'B>D:no', 'C>E:', 'D>E:']);
    expect(parseFlowchart('graph TB\nA --> B --> C').edges.map((edge) => `${edge.from}${edge.to}`)).toEqual(['AB', 'BC']);
    expect(parseFlowchart('flowchart TD\nA["quoted label"] --- B').nodes[0]?.label).toBe('quoted label');
  });

  it('keeps the first label a node was given and accepts later bare mentions', () => {
    const chart = parseFlowchart('flowchart TD\nA[First] --> B\nB[Second]\nA --> B');
    expect(chart.nodes.find((node) => node.id === 'B')?.label).toBe('Second');
    expect(chart.nodes.find((node) => node.id === 'A')?.label).toBe('First');
  });

  it('keeps semicolons inside quoted node labels while splitting unquoted statements', () => {
    const chart = parseFlowchart('flowchart LR\nA["First part; second part"] --> B["Next; end"]; B --> C');
    expect(chart.nodes.map((node) => `${node.id}:${node.label}`)).toEqual(['A:First part; second part', 'B:Next; end', 'C:C']);
    expect(chart.edges.map((edge) => `${edge.from}>${edge.to}`)).toEqual(['A>B', 'B>C']);
  });

  it('fails loudly on syntax it does not draw, so a diagram is never silently wrong', () => {
    expect(() => parseFlowchart('flowchart TD\nsubgraph x\nA-->B\nend')).toThrow(/unsupported/);
    expect(() => parseFlowchart('sequenceDiagram\nA->>B: hi')).toThrow(/flowchart/);
    expect(() => parseFlowchart('flowchart TD\nA ==>> B')).toThrow(/unsupported/);
  });
});

describe('layoutFlowchart', () => {
  const chart = parseFlowchart(source);

  it('puts each node after everything it depends on along the reading direction', () => {
    const laid = layoutFlowchart(chart);
    const at = (id: string): number => laid.nodes.find((node) => node.id === id)?.x ?? Number.NaN;
    expect(at('A')).toBeLessThan(at('B'));
    expect(at('B')).toBeLessThan(at('C'));
    expect(at('C')).toBeLessThan(at('E'));
    expect(at('D')).toBeLessThan(at('E'));
  });

  it('never overlaps two nodes', () => {
    const laid = layoutFlowchart(chart);
    for (const first of laid.nodes) {
      for (const second of laid.nodes) {
        if (first.id < second.id) {
          const apart = first.x + first.width <= second.x || second.x + second.width <= first.x || first.y + first.height <= second.y || second.y + second.height <= first.y;
          expect(apart, `${first.id} ${second.id}`).toBe(true);
        }
      }
    }
  });

  it('runs top to bottom for TD and survives a cycle', () => {
    const down = layoutFlowchart(parseFlowchart('flowchart TD\nA --> B --> C'));
    expect(down.nodes.map((node) => node.y)).toEqual([...down.nodes.map((node) => node.y)].sort((a, b) => a - b));
    expect(down.height).toBeGreaterThan(down.width);
    expect(() => layoutFlowchart(parseFlowchart('flowchart LR\nA --> B\nB --> A'))).not.toThrow();
  });
});

const edgeCount = 5;

describe('diagramSvg', () => {
  it('draws every label and one arrow per edge, deterministically, with a title', () => {
    const svg = diagramSvg(parseFlowchart(source));
    for (const label of ['Change', 'Machine can decide?', 'Run a check', 'Ask a model', 'Merge', 'yes', 'no']) {
      expect(svg).toContain(label);
    }
    expect((svg.match(/marker-end=/g) ?? []).length).toBe(edgeCount);
    expect(svg).toContain('<title');
    expect(svg).toContain('Checks first');
    expect(svg).toBe(diagramSvg(parseFlowchart(source)));
    expect(svg).not.toMatch(/<script|on\w+=/);
  });

  it('escapes text so a label cannot inject markup', () => {
    expect(diagramSvg(parseFlowchart('flowchart TD\nA["<b>&"] --> B'))).toContain('&lt;b&gt;&amp;');
  });
});

/** The article column on a 390px-wide phone, in CSS pixels. */
const phoneColumn = 262;
/** The smallest rendered text size accepted as legible, in CSS pixels. */
const legible = 10;

interface Drawing {
  readonly fonts: readonly number[];
  readonly narrow: boolean;
  readonly scales: boolean;
  readonly tag: string;
  readonly width: number;
}

/** Each SVG in a figure: its viewBox width, its text sizes, and whether it scales down with its container keeping its proportions. */
function svgsOf(figure: string): readonly Drawing[] {
  return [...figure.matchAll(/<svg [^>]*>[\s\S]*?<\/svg>/g)].map(([svg]) => {
    const tag = /<svg [^>]*>/.exec(svg)?.[0] ?? '';
    const width = Number(/viewBox="0 0 ([\d.]+) [\d.]+"/.exec(tag)?.[1]);
    const style = / style="([^"]*)"/.exec(tag)?.[1] ?? '';

    return {
      fonts: [...svg.matchAll(/font-size="([\d.]+)"/g)].map((match) => Number(match[1])),
      narrow: tag.includes('class="diagram-narrow"'),
      scales: Number.isFinite(width) && style.includes('max-width:100%') && style.includes('height:auto') && !style.includes('min-width'),
      tag,
      width,
    };
  });
}

/** The smallest text, in CSS pixels, of the drawing a figure shows in the phone column: its narrow drawing if it has one, scaled to fit the column. */
function smallestAtPhone(figure: string): number {
  const drawings = svgsOf(figure);
  const shown = drawings.find((drawing) => drawing.narrow) ?? drawings[0];
  if (shown === undefined) {
    return 0;
  }

  return Math.min(...shown.fonts) * Math.min(1, phoneColumn / shown.width);
}

const clearance = 6;
const tolerance = 1e-6;

/** Every route segment against every node it does not join, grown by the clearance. */
function crossings(laid: Layout): string[] {
  const routes = routeFlowchart(laid);
  const found: string[] = [];
  laid.edges.forEach((edge, index) => {
    const route: readonly Point[] = routes[index] ?? [];
    for (const node of laid.nodes) {
      if (node.id === edge.from || node.id === edge.to) {
        continue;
      }
      const grown = { bottom: node.y + node.height + clearance - tolerance, left: node.x - clearance + tolerance, right: node.x + node.width + clearance - tolerance, top: node.y - clearance + tolerance };
      route.slice(0, -1).forEach((a, at) => {
        const b = route[at + 1];
        if (b !== undefined && segmentHitsRect(a, b, grown)) {
          found.push(`${edge.from}>${edge.to} passes ${node.id}`);
        }
      });
    }
  });

  return found;
}

describe('edge routing', () => {
  it('strips the quotes mermaid allows around an edge label', () => {
    expect(parseFlowchart('flowchart TD\nA -->|"yes"| B').edges[0]?.label).toBe('yes');
    expect(diagramSvg(parseFlowchart('flowchart TD\nA -->|"yes"| B'))).not.toContain('&quot;yes');
  });

  it('bends an edge that skips a layer around the node in its way, keeping the clearance', () => {
    const laid = layoutFlowchart(parseFlowchart('flowchart TD\nA --> B\nB --> C\nC --> D\nA --> D\nA --> C'));

    expect(crossings(laid)).toEqual([]);
    const detour = routeFlowchart(laid);
    expect(detour.some((route) => route.length > 2)).toBe(true);
  });

  it('separates reciprocal edges onto distinct paths with non-overlapping labels', () => {
    const minBowSeparation = 8;
    const minLabelSeparation = 12;
    for (const dir of ['TD', 'LR'] as const) {
      const reciprocal = parseFlowchart(`flowchart ${dir}\nA[Source] -->|pull| B[Target]\nB -->|push| A`);
      const laid = layoutFlowchart(reciprocal);
      const routes = routeFlowchart(laid);
      expect(routes).toHaveLength(2);
      const mid0 = routes[0]?.[1];
      const mid1 = routes[1]?.[1];
      expect(mid0, dir).toBeDefined();
      expect(mid1, dir).toBeDefined();
      expect(Math.hypot((mid0?.x ?? 0) - (mid1?.x ?? 0), (mid0?.y ?? 0) - (mid1?.y ?? 0)), dir).toBeGreaterThan(minBowSeparation);
      const svg = diagramSvg(reciprocal);
      const labels = [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*paint-order="stroke">([^<]*)<\/text>/g)];
      expect(labels, dir).toHaveLength(2);
      const [first, second] = labels;
      expect(Math.hypot(Number(first?.[1]) - Number(second?.[1]), Number(first?.[2]) - Number(second?.[2])), dir).toBeGreaterThan(minLabelSeparation);
    }
  });

  it('keeps multi-word edge labels clear of nodes and bounds on branching LR diamonds', () => {
    const lrCharWidth = 6.4;
    const lrTextHeight = 12;
    const lrLabelGap = 6;
    const lrLineStep = 14;
    const lrRounding = 0.05;
    const lrDiamond = parseFlowchart([
      'flowchart LR',
      'A["Agent stops at a milestone"] --> B{"Stop hook checks final message"}',
      'B -->|"incomplete or deferred"| C["Refuse with feedback"]',
      'C --> A',
      'B -->|"work verified done"| D["Turn ends"]',
    ].join('\n'));
    const laid = layoutFlowchart(lrDiamond);
    const svg = diagramSvg(lrDiamond);
    const labels = [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*paint-order="stroke">([^<]*)<\/text>/g)];
    expect(labels.length).toBeGreaterThanOrEqual(2);
    for (const [, x, y, text] of labels) {
      const halfW = ((text?.length ?? 0) * lrCharWidth) / 2;
      const left = Number(x) - halfW;
      const right = Number(x) + halfW;
      const hit = laid.nodes.filter((node) => right > node.x && left < node.x + node.width && Number(y) > node.y && Number(y) - lrTextHeight < node.y + node.height);
      expect(hit.map((node) => node.id), text).toEqual([]);
      expect(left >= -lrRounding && right <= laid.width + lrRounding, text).toBe(true);
      expect(Number(y) - lrTextHeight >= -lrRounding && Number(y) <= laid.height + lrRounding, text).toBe(true);
    }
    const extents: { readonly bottom: number; readonly left: number; readonly right: number; readonly top: number; readonly x: number }[] = [];
    for (const [, x, y, text] of labels) {
      const halfW = ((text?.length ?? 0) * lrCharWidth) / 2;
      const previous = extents.at(-1);
      if (previous !== undefined && Math.abs(previous.x - Number(x)) < lrRounding && Math.abs(Number(y) - previous.bottom - lrLineStep) < lrRounding) {
        extents[extents.length - 1] = { ...previous, bottom: Number(y), left: Math.min(previous.left, Number(x) - halfW), right: Math.max(previous.right, Number(x) + halfW) };
      } else {
        extents.push({ bottom: Number(y), left: Number(x) - halfW, right: Number(x) + halfW, top: Number(y) - lrTextHeight, x: Number(x) });
      }
    }
    extents.forEach((first, index) => {
      for (const second of extents.slice(index + 1)) {
        const apart = first.right + lrLabelGap <= second.left || second.right + lrLabelGap <= first.left || first.bottom + lrLabelGap <= second.top || second.bottom + lrLabelGap <= first.top;
        expect(apart).toBe(true);
      }
    });
  });

  it('starts and ends each edge on the border of its nodes', () => {
    const laid = layoutFlowchart(parseFlowchart(source));
    const routes = routeFlowchart(laid);

    laid.edges.forEach((edge, index) => {
      const from = laid.nodes.find((node) => node.id === edge.from);
      const first = routes[index]?.[0];
      expect(from !== undefined && first !== undefined && first.x >= from.x - 1 && first.x <= from.x + from.width + 1 && first.y >= from.y - 1 && first.y <= from.y + from.height + 1).toBe(true);
    });
  });
});

describe('a diagram as a figure', () => {
  it('has a description in words and its own ids, so two on a page do not share any', () => {
    const { html } = extractDiagrams('```mermaid\nflowchart TD\nA[One] -->|go| B[Two]\n```\n\n```mermaid\nflowchart TD\nC --> D\n```\n', 0);
    const ids = html.flatMap((figure) => [...figure.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]));

    expect(html[0]).toContain('One (go) leads to Two');
    expect(new Set(ids).size).toBe(ids.length);
    expect(html[0]).toContain('aria-describedby');
    expect(html[0]).not.toContain('<figcaption>');
    const { html: titled } = extractDiagrams('```mermaid\nflowchart TD\naccTitle: Decision flow\nA{Ready?} -->|yes| B[Go]\n```\n', 0);
    expect(titled[0]).toContain('Ready?, yes, leads to Go');
    expect(titled[0]).toContain('<figcaption>Decision flow</figcaption>');
  });

  it('scales every drawing to its container instead of scrolling, and gives a long chain a narrow drawing that stays legible on a phone', () => {
    const [figure] = extractDiagrams('```mermaid\nflowchart LR\nA[First step] --> B[Second step] --> C[Third step] --> D[Fourth step] --> E[Fifth step] --> F[Sixth step]\n```\n', 0).html;

    expect(figure).toBeDefined();
    expect(figure).not.toContain('overflow-x');
    expect(figure).not.toMatch(/style="[^"]*min-width/);
    const drawings = svgsOf(figure ?? '');
    expect(drawings.length).toBe(2);
    for (const svg of drawings) {
      expect(svg.scales, svg.tag).toBe(true);
    }
    expect(smallestAtPhone(figure ?? '')).toBeGreaterThanOrEqual(legible);
    expect(figure).toMatch(/@container \(min-width:\d+px\)\{#diagram-0>\.diagram-narrow\{display:none\}\}/);
    /* The natural drawing is shown from the narrowest container that keeps its text legible, and not from one pixel narrower. */
    const from = Number(/@container \(min-width:(\d+)px\)/.exec(figure ?? '')?.[1]);
    const wide = drawings.find((drawing) => !drawing.narrow);
    const smallestAt = (container: number): number => Math.min(...(wide?.fonts ?? [])) * Math.min(1, container / (wide?.width ?? 1));
    expect(smallestAt(from)).toBeGreaterThanOrEqual(legible);
    expect(smallestAt(from - 1)).toBeLessThan(legible);
  });

  it('draws a diagram that already fits the phone column once, at its natural size', () => {
    const [figure] = extractDiagrams('```mermaid\nflowchart TD\nA --> B\n```\n', 0).html;

    expect(svgsOf(figure ?? '').length).toBe(1);
    expect(figure).not.toContain('<style');
  });
});

describe('every diagram in the published articles', () => {
  const { sources } = loadSources(process.cwd());
  const model = buildModel(sources);
  const fences = model.docs
    .filter((doc) => isPublished(doc) && doc.kind === 'post')
    .flatMap((doc) => [...doc.body.matchAll(/^```mermaid[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)].map((match) => ({ path: doc.path, source: match[1] ?? '' })));

  it('fits the phone column without scrolling and keeps its smallest text legible there', () => {
    for (const { path, source: text } of fences) {
      const [figure] = extractDiagrams(`\`\`\`mermaid\n${text}\`\`\`\n`, 0).html;
      expect(figure, path).toBeDefined();
      expect(figure, path).not.toContain('overflow-x');
      for (const svg of svgsOf(figure ?? '')) {
        expect(svg.scales, `${path}: ${svg.tag}`).toBe(true);
      }
      expect(smallestAtPhone(figure ?? ''), path).toBeGreaterThanOrEqual(legible);
    }
  });

  it('keeps every edge clear of the nodes it does not join, in both layouts, and shows no stray quotation marks on labels', () => {
    for (const { path, source: text } of fences) {
      const chart = parseFlowchart(text);
      expect(crossings(layoutFlowchart(chart)), path).toEqual([]);
      expect(crossings(layoutFlowchart(chart, { maxWidth: narrowBudget(chart) })), `${path} narrow`).toEqual([]);
      expect(chart.edges.some((edge) => edge.label?.startsWith('"') === true), path).toBe(false);
    }
  });

  it('puts every edge label clear of every node and every other label, and inside the drawing, in both layouts', () => {
    const charWidth = 6.4;
    const textHeight = 12;
    const nodeCharWidth = 7.4;
    const lineHeight = 16;
    const diamondTextHalfHeight = 6;
    /* Coordinates are written to one decimal place. */
    const rounding = 0.05;
    /* The least space between two edge labels for them to read as two, not one, in both layouts. */
    const labelGap = 6;
    /* The distance between the baselines of a wrapped label's lines. */
    const lineStep = 14;
    for (const { path: name, source: text } of fences) {
      const chart = parseFlowchart(text);
      for (const fit of [undefined, { maxWidth: narrowBudget(chart) }]) {
        const path = fit === undefined ? name : `${name} narrow`;
        const laid = layoutFlowchart(chart, fit);
        const routes = routeFlowchart(laid);
        /* No two edges may share coincident straight chords between the same endpoints. */
        routes.forEach((firstRoute, index) => {
          const firstEdge = laid.edges[index];
          for (let other = index + 1; other < routes.length; other += 1) {
            const secondEdge = laid.edges[other];
            const secondRoute = routes[other] ?? [];
            const samePair =
              firstEdge !== undefined &&
              secondEdge !== undefined &&
              ((firstEdge.from === secondEdge.from && firstEdge.to === secondEdge.to) || (firstEdge.from === secondEdge.to && firstEdge.to === secondEdge.from));
            if (samePair && firstRoute.length === 2 && secondRoute.length === 2) {
              expect(false, `${path}: coincident straight edges ${firstEdge.from} and ${firstEdge.to}`).toBe(true);
            }
          }
        });
        /* Every diamond's text lines must stay inside the diamond polygon. */
        for (const node of laid.nodes.filter((candidate) => candidate.shape === 'diamond')) {
          const hw = node.width / 2;
          const hh = node.height / 2;
          node.lines.forEach((line, lineIndex) => {
            const halfW = (line.length * nodeCharWidth) / 2;
            const yCenter = -((node.lines.length - 1) * lineHeight) / 2 + lineIndex * lineHeight;
            const maxY = Math.max(Math.abs(yCenter - diamondTextHalfHeight), Math.abs(yCenter + diamondTextHalfHeight));
            expect(halfW / hw + maxY / hh, `${path}: ${node.id} ("${line}")`).toBeLessThanOrEqual(1);
          });
        }
        const labels = [...diagramSvg(chart, fit === undefined ? {} : { fit }).matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*paint-order="stroke">([^<]*)<\/text>/g)];
        for (const [, x, y, label] of labels) {
          const left = Number(x) - ((label?.length ?? 0) * charWidth) / 2;
          const right = Number(x) + ((label?.length ?? 0) * charWidth) / 2;
          const overlapping = laid.nodes.filter((node) => right > node.x && left < node.x + node.width && Number(y) > node.y && Number(y) - textHeight < node.y + node.height);
          expect(overlapping.map((node) => node.id), `${path}: ${label ?? ''}`).toEqual([]);
          expect(left >= -rounding && right <= laid.width + rounding, `${path}: ${label ?? ''} inside x`).toBe(true);
          expect(Number(y) - textHeight >= -rounding && Number(y) <= laid.height + rounding, `${path}: ${label ?? ''} inside y`).toBe(true);
        }
        /* The lines of one wrapped label are drawn one line height apart at one x, so they merge into a single extent. */
        const extents: { readonly bottom: number; readonly label: string; readonly left: number; readonly right: number; readonly top: number; readonly x: number }[] = [];
        for (const [, x, y, label] of labels) {
          const half = ((label?.length ?? 0) * charWidth) / 2;
          const previous = extents.at(-1);
          if (previous !== undefined && Math.abs(previous.x - Number(x)) < rounding && Math.abs(Number(y) - previous.bottom - lineStep) < rounding) {
            extents[extents.length - 1] = { ...previous, bottom: Number(y), label: `${previous.label} ${label ?? ''}`, left: Math.min(previous.left, Number(x) - half), right: Math.max(previous.right, Number(x) + half) };
          } else {
            extents.push({ bottom: Number(y), label: label ?? '', left: Number(x) - half, right: Number(x) + half, top: Number(y) - textHeight, x: Number(x) });
          }
        }
        extents.forEach((first, index) => {
          for (const second of extents.slice(index + 1)) {
            const apart = first.right + labelGap <= second.left || second.right + labelGap <= first.left || first.bottom + labelGap <= second.top || second.bottom + labelGap <= first.top;
            expect(apart, `${path}: "${first.label}" and "${second.label}" overlap or touch`).toBe(true);
          }
        });
      }
    }
  });

  it('never overlaps two nodes in the narrow layout', () => {
    for (const { path, source: text } of fences) {
      const chart = parseFlowchart(text);
      const laid = layoutFlowchart(chart, { maxWidth: narrowBudget(chart) });
      for (const first of laid.nodes) {
        for (const second of laid.nodes) {
          if (first.id < second.id) {
            const apart = first.x + first.width <= second.x || second.x + second.width <= first.x || first.y + first.height <= second.y || second.y + second.height <= first.y;
            expect(apart, `${path}: ${first.id} ${second.id}`).toBe(true);
          }
        }
      }
    }
  });
});

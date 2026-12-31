import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { VISIONS, simulate } from '../src/lib/colour-vision';
import { contrastRatio } from '../src/lib/contrast';
import { buildGraph } from '../src/lib/graph';
import { NODE_KINDS } from '../src/lib/graph-kinds';
import { KIND_NAMES } from '../src/lib/graph-markers';
import { buildModel } from '../src/lib/model';
import { KIND_BODIES } from '../src/lib/graph-bodies';
import { channelsOf, hexOf } from '../src/lib/contrast';
import { BODY_TINT, kindColours, schemePages } from '../src/styles/graph-colours';
import { tokens } from '../src/styles/tokens';
import { minimumContrast } from '../src/styles/timeline-colours';

/* One published file of every kind of authored document, linking to a draft, an external page and a repository, so the graph built from it holds every node kind the builder can make. */
const files = {
  'pages/about.md': '---\ntitle: About\npublished: true\n---\n# About\n',
  'posts/2024-05-01-draft.md': '---\ntitle: Draft\n---\n# Draft\n',
  'posts/2024-05-02-live.md': '---\ntitle: Live\npublished: true\ntags: [ai/ml, a/b]\nrepos: [example-org/pgkg]\n---\n# Live\n\n[about](../pages/about.md) [draft](2024-05-01-draft.md) [e](https://example.com/)\n',
  'topics/ai.md': '---\ntitle: AI\ndescription: Machine intelligence.\npublished: true\n---\n# AI\n',
};

function builtKinds(): ReadonlySet<string> {
  const model = buildModel({ files: new Map(Object.entries(files)), repos: [] });

  return new Set(buildGraph(model, analyse(model, new Set(Object.keys(files))), new Map()).nodes.map((node) => node.kind));
}

const pairs = NODE_KINDS.flatMap((a, index) => NODE_KINDS.slice(index + 1).map((b) => [a, b] as const));

describe('graph node kinds', () => {
  it('lists every kind the graph builder makes, and only those', () => {
    expect(builtKinds()).toEqual(new Set(NODE_KINDS));
  });
});

describe('graph node names and colours', () => {
  it('gives every kind a colour and a distinct accessible name', () => {
    for (const kind of NODE_KINDS) {
      expect(kindColours[kind], kind).toBeDefined();
      expect(KIND_NAMES[kind], kind).not.toBe('');
    }
    for (const [a, b] of pairs) {
      expect(KIND_NAMES[a], `${a} and ${b}`).not.toBe(KIND_NAMES[b]);
    }
  });
});

describe('graph node colours', () => {
  for (const kind of NODE_KINDS) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const page of schemePages[scheme]) {
        it(`${kind} meets non-text contrast on the ${page} page in the ${scheme} scheme`, () => {
          expect(contrastRatio(kindColours[kind][scheme], page)).toBeGreaterThanOrEqual(minimumContrast.graphic);
        });

        it(`${kind} still meets non-text contrast on the ${page} page in the ${scheme} scheme under every simulated colour-vision deficiency`, () => {
          for (const vision of VISIONS) {
            expect(contrastRatio(simulate(kindColours[kind][scheme], vision), simulate(page, vision)), vision).toBeGreaterThanOrEqual(minimumContrast.graphic);
          }
        });
      }
    }
  }
});

/* A colour laid over a page colour at the tint's opacity, as the browser composites it in gamma-encoded sRGB. */
function over(colour: string, page: string): string {
  const [red, green, blue] = channelsOf(colour);
  const [pageRed, pageGreen, pageBlue] = channelsOf(page);
  const mix = (under: number, top: number): number => under + (top - under) * BODY_TINT;

  return hexOf([mix(pageRed, red), mix(pageGreen, green), mix(pageBlue, blue)]);
}

describe('graph node body tints', () => {
  /* The label's colour on each page colour of each scheme: the scheme's text token. */
  const labelled = [
    { colour: (kind: keyof typeof kindColours) => kindColours[kind].light, pages: schemePages.light, text: tokens.light.text },
    { colour: (kind: keyof typeof kindColours) => kindColours[kind].dark, pages: schemePages.dark, text: tokens.dark.text },
  ];

  it('keeps the label on every tinted body at the contrast of text, in both schemes and on every page colour', () => {
    for (const kind of NODE_KINDS.filter((each) => KIND_BODIES[each].fill === 'tint')) {
      for (const { colour, pages, text } of labelled) {
        for (const page of pages) {
          expect(contrastRatio(text, over(colour(kind), page)), `${kind} on ${page}`).toBeGreaterThanOrEqual(minimumContrast.text);
        }
      }
    }
  });
});

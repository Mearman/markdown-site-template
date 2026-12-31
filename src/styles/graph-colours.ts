import { VISIONS, simulate } from '../lib/colour-vision';
import { channelsOf, contrastRatio, eachChannel, hexOf } from '../lib/contrast';
import type { NodeKind } from '../lib/graph-kinds';

import { minimumContrast } from './timeline-colours';
import { tokens } from './tokens';

/** Every page colour each colour scheme paints: the light scheme's soft and white modes, and the dark scheme's dark and black modes. */
export const schemePages = {
  dark: [tokens.dark.background, tokens.black.background],
  light: [tokens.soft.background, tokens.white.background],
} as const;

type Scheme = keyof typeof schemePages;

/* The Okabe-Ito colour-blind-safe categorical palette (Masataka Okabe and Kei Ito, "Color Universal Design", https://jfly.uni-koeln.de/color/, snapshot https://web.archive.org/web/20261207044327/https://jfly.uni-koeln.de/color/, figure 16), one hue per kind. Its yellow is left out, as it cannot reach 3:1 on a light page, and its black is the not-written-yet kind's neutral, which is the site's muted token, the grey it already uses for what is quiet. */
const okabeIto = {
  blue: '#0072b2',
  bluishGreen: '#009e73',
  orange: '#e69f00',
  reddishPurple: '#cc79a7',
  skyBlue: '#56b4e9',
  vermilion: '#d55e00',
} as const;

const hues = {
  external: okabeIto.skyBlue,
  page: okabeIto.vermilion,
  post: okabeIto.blue,
  repo: okabeIto.orange,
  tag: okabeIto.reddishPurple,
  topic: okabeIto.bluishGreen,
} as const satisfies Record<Exclude<NodeKind, 'ghost'>, string>;

/* How far each try moves a hue towards black on a light page or white on a dark one, as a share of the way, and the most tries there can be before the hue is black or white, which always meets the floor. */
const SHADE_STEP = 0.05;
const SHADE_STEPS = 1 / SHADE_STEP;

/* The colour every page colour of a scheme is shaded towards: black on light pages, white on dark ones. */
const shadeTarget = { dark: 1, light: 0 } as const;

function meetsFloor(colour: string, scheme: Scheme): boolean {
  return schemePages[scheme].every((page) => contrastRatio(colour, page) >= minimumContrast.graphic && VISIONS.every((vision) => contrastRatio(simulate(colour, vision), simulate(page, vision)) >= minimumContrast.graphic));
}

/**
 * A hue as near to itself as a scheme allows: unchanged when it already meets the WCAG non-text contrast floor (1.4.11, https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html, snapshot https://web.archive.org/web/20261214064601/https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) on every page colour of the scheme, both as seen and under every simulated colour-vision deficiency, else mixed towards black (light) or white (dark) in `SHADE_STEP` steps of gamma-encoded sRGB until it does.
 * @param hue - A `#rrggbb` colour.
 * @param scheme - The colour scheme it is drawn in.
 * @returns The shaded colour.
 */
export function shadeFor(hue: string, scheme: Scheme): string {
  const target = shadeTarget[scheme];
  for (let step = 0; step <= SHADE_STEPS; step += 1) {
    const share = step * SHADE_STEP;
    const shaded = hexOf(eachChannel(channelsOf(hue), (channel) => channel + (target - channel) * share));
    if (meetsFloor(shaded, scheme)) {
      return shaded;
    }
  }

  throw new Error(`${hue} meets non-text contrast nowhere between itself and ${scheme === 'light' ? 'black' : 'white'}`);
}

function both(hue: string): { readonly dark: string; readonly light: string } {
  return { dark: shadeFor(hue, 'dark'), light: shadeFor(hue, 'light') };
}

/** How opaque the tint of a filled body is over the page: light enough that the label on it keeps the contrast of text (`minimumContrast.text`) in every page colour, which `test/graph-markers.unit.test.ts` checks. */
export const BODY_TINT = 0.16;

/** The colour of each kind's body and incoming edges in each scheme, derived from its Okabe-Ito hue by `shadeFor`. */
export const kindColours: Readonly<Record<NodeKind, { readonly dark: string; readonly light: string }>> = {
  external: both(hues.external),
  ghost: { dark: tokens.dark.muted, light: tokens.light.muted },
  page: both(hues.page),
  post: both(hues.post),
  repo: both(hues.repo),
  tag: both(hues.tag),
  topic: both(hues.topic),
};

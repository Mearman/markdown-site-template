import { describe, expect, it } from 'vitest';

import { contrastRatio } from '../src/lib/contrast';
import { primaryShade, teal } from '../src/styles/mantine-theme';
import { minimumContrast } from '../src/styles/timeline-colours';
import { tokens } from '../src/styles/tokens';

/* Every page colour the modes paint, with the token set and link shade its scheme selects. */
const pages = [
  { background: tokens.soft.background, mode: 'light', scheme: tokens.light, shade: primaryShade.light },
  { background: tokens.white.background, mode: 'white', scheme: tokens.light, shade: primaryShade.light },
  { background: tokens.dark.background, mode: 'dark', scheme: tokens.dark, shade: primaryShade.dark },
  { background: tokens.black.background, mode: 'black', scheme: tokens.dark, shade: primaryShade.dark },
] as const;

const textTokens = ['muted', 'strong', 'text'] as const;

describe('site colours', () => {
  for (const page of pages) {
    for (const token of textTokens) {
      it(`${token} text meets AA on the ${page.mode} page`, () => {
        expect(contrastRatio(page.scheme[token], page.background)).toBeGreaterThanOrEqual(minimumContrast.text);
      });
    }

    it(`links in the primary shade meet AA on the ${page.mode} page`, () => {
      expect(contrastRatio(teal[page.shade], page.background)).toBeGreaterThanOrEqual(minimumContrast.text);
    });
  }
});

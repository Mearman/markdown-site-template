import { describe, expect, it } from 'vitest';

import { contrastRatio } from '../src/lib/contrast';
import { minimumContrast, timelineColours } from '../src/styles/timeline-colours';
import { tokens } from '../src/styles/tokens';

/* Every page colour the modes paint, with the token set its scheme selects. */
const pages = [
  { background: tokens.soft.background, mode: 'light', scheme: tokens.light },
  { background: tokens.white.background, mode: 'white', scheme: tokens.light },
  { background: tokens.dark.background, mode: 'dark', scheme: tokens.dark },
  { background: tokens.black.background, mode: 'black', scheme: tokens.dark },
] as const;

/* The highest contrast WCAG defines, black on white. */
const blackOnWhite = 21;

describe('contrastRatio', () => {
  it('matches the WCAG extremes and is symmetric', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(blackOnWhite);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    expect(contrastRatio('#ffffff', '#15847d')).toBeCloseTo(contrastRatio('#15847d', '#ffffff'));
  });

  it('rejects a colour that is not #rrggbb', () => {
    expect(() => contrastRatio('teal', '#ffffff')).toThrow(/#rrggbb/);
  });
});

describe('timeline colours', () => {
  for (const [role, { kind, token }] of Object.entries(timelineColours)) {
    for (const page of pages) {
      it(`${role} meets ${kind} contrast on the ${page.mode} page`, () => {
        expect(contrastRatio(page.scheme[token], page.background)).toBeGreaterThanOrEqual(minimumContrast[kind]);
      });
    }
  }
});

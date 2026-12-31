import { describe, expect, it } from 'vitest';

import { VISIONS, simulate } from '../src/lib/colour-vision';
import { channelsOf } from '../src/lib/contrast';

describe('simulate', () => {
  it('leaves black and white as they are under every deficiency', () => {
    for (const vision of VISIONS) {
      expect(simulate('#000000', vision), vision).toBe('#000000');
      expect(simulate('#ffffff', vision), vision).toBe('#ffffff');
    }
  });

  it('turns every colour grey under achromatopsia, keeping its relative luminance', () => {
    expect(simulate('#0072b2', 'achromatopsia')).toBe('#6d6d6d');
    expect(simulate('#00ff00', 'achromatopsia')).toBe('#dcdcdc');
  });

  it('applies the Machado 2009 matrices in linear RGB', () => {
    /* Pure red is (1, 0, 0) in linear RGB, so its simulation is the matrix's first column, clamped to the gamut and encoded back to sRGB. */
    expect(simulate('#ff0000', 'protanopia')).toBe('#6d5f00');
    expect(simulate('#ff0000', 'deuteranopia')).toBe('#a39000');
    expect(simulate('#ff0000', 'tritanopia')).toBe('#ff000f');
  });

  it('makes the classic red-green confusion pair alike for a deuteranope and leaves it apart for a tritanope', () => {
    const red = '#d55e00';
    const green = '#5d8c00';

    const gap = (vision: (typeof VISIONS)[number]): number => {
      const a = channelsOf(simulate(red, vision));
      const b = channelsOf(simulate(green, vision));

      return a.reduce((sum, channel, index) => sum + Math.abs(channel - (b[index] ?? channel)), 0);
    };

    expect(gap('deuteranopia')).toBeLessThan(gap('tritanopia'));
  });

  it('rejects a colour that is not #rrggbb', () => {
    expect(() => simulate('red', 'protanopia')).toThrow(/#rrggbb/u);
  });
});

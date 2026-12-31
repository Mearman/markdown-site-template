import { describe, expect, it } from 'vitest';

import { desktopMinimapQuery, minimapDesktopWidth, minimapPhoneStripWidth, minimapTouchTarget, phoneMinimapQuery } from '../src/lib/minimap';
import { desktopMinimap } from '../src/styles/layout.css';

describe('the breakpoint between the desktop layout and the phone one', () => {
  it('is one named width that the stylesheets read', () => {
    expect(desktopMinimap).toBe(desktopMinimapQuery);
    expect(desktopMinimapQuery).toBe(`screen and (min-width: ${String(minimapDesktopWidth)}px)`);
  });

  it('puts every whole pixel width in exactly one of the two layouts', () => {
    const phoneMax = Number(/max-width: ([\d.]+)px/.exec(phoneMinimapQuery)?.[1]);
    expect(phoneMax).toBeLessThan(minimapDesktopWidth);
    expect(phoneMax).toBeGreaterThan(minimapDesktopWidth - 1);
  });

  it('asks for a touch target of at least the 24 CSS pixels of WCAG 2.5.8', () => {
    const wcagMinimum = 24;
    expect(minimapTouchTarget).toBeGreaterThanOrEqual(wcagMinimum);
  });

  it('draws the shut strip narrower than what a finger presses', () => {
    expect(minimapPhoneStripWidth).toBeLessThan(minimapTouchTarget);
  });
});

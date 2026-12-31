import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import type { ThemeMode } from '../src/lib/theme-mode';
import { applyStoredMode, nextMode, parseMode, schemeAttribute, schemeFor, themeModeAttribute, themeModes, themeScript, themeStorageKey } from '../src/lib/theme-mode';

/** A stand-in for the browser globals the page script reads and writes. */
function fakeBrowser(stored: string | null, prefersDark: boolean): { readonly attributes: Map<string, string>; readonly document: unknown; readonly window: unknown } {
  const attributes = new Map<string, string>();

  return {
    attributes,
    document: { documentElement: { setAttribute: (name: string, value: string): void => void attributes.set(name, value) } },
    window: { localStorage: { getItem: (key: string): string | null => (key === themeStorageKey ? stored : null) }, matchMedia: () => ({ matches: prefersDark }) },
  };
}

describe('theme modes', () => {
  it('cycles through every mode in order and wraps from the last to the first', () => {
    const visited: ThemeMode[] = ['auto'];
    for (let step = 1; step < themeModes.length; step += 1) {
      const previous = visited.at(-1);
      expect(previous).toBeDefined();
      visited.push(nextMode(previous ?? 'auto'));
    }

    expect(visited).toEqual([...themeModes]);
    expect(nextMode(themeModes.at(-1) ?? 'auto')).toBe(themeModes[0]);
  });

  it('offers auto, black, dark, light and white', () => {
    expect(themeModes).toEqual(['auto', 'black', 'dark', 'light', 'white']);
  });

  it('reads a stored value only when it is a mode', () => {
    for (const mode of themeModes) {
      expect(parseMode(mode)).toBe(mode);
    }
    expect(parseMode(null)).toBeUndefined();
    expect(parseMode('sepia')).toBeUndefined();
  });

  it('puts black and dark in the dark scheme, light and white in the light one, and lets auto follow the system', () => {
    expect(schemeFor('black', false)).toBe('dark');
    expect(schemeFor('dark', false)).toBe('dark');
    expect(schemeFor('light', true)).toBe('light');
    expect(schemeFor('white', true)).toBe('light');
    expect(schemeFor('auto', true)).toBe('dark');
    expect(schemeFor('auto', false)).toBe('light');
  });
});

describe('the pre-paint script', () => {
  const cases = themeModes.flatMap((mode) => [true, false].map((prefersDark) => ({ mode, prefersDark })));

  it.each(cases)('applies $mode with a dark system preference of $prefersDark exactly as the control does', ({ mode, prefersDark }) => {
    const { attributes, document, window } = fakeBrowser(mode, prefersDark);
    vi.stubGlobal('window', window);
    vi.stubGlobal('document', document);
    applyStoredMode();
    vi.unstubAllGlobals();

    expect(attributes.get(themeModeAttribute)).toBe(mode);
    expect(attributes.get(schemeAttribute)).toBe(schemeFor(mode, prefersDark));
  });

  it('is the same code when it runs as the inline script in the head', () => {
    for (const { mode, prefersDark } of cases) {
      const { attributes, document, window } = fakeBrowser(mode, prefersDark);
      runInNewContext(themeScript, { document, window });

      expect(attributes.get(themeModeAttribute)).toBe(mode);
      expect(attributes.get(schemeAttribute)).toBe(schemeFor(mode, prefersDark));
    }
  });

  it('treats nothing stored, or something that is not a mode, as auto', () => {
    for (const stored of [null, 'sepia']) {
      const { attributes, document, window } = fakeBrowser(stored, true);
      runInNewContext(themeScript, { document, window });

      expect(attributes.get(themeModeAttribute)).toBe('auto');
      expect(attributes.get(schemeAttribute)).toBe('dark');
    }
  });
});

/** The theme modes, in the order the control cycles through them. */
export const themeModes = ['auto', 'black', 'dark', 'light', 'white'] as const;

export type ThemeMode = (typeof themeModes)[number];

/** The colour scheme Mantine and the dark or light tokens follow. Black is a darker dark and white a purer light, so each belongs to one of the two. */
export type ColourScheme = 'dark' | 'light';

/** The local storage key that holds the chosen mode. */
export const themeStorageKey = 'site-theme-mode';

/** The attribute on the root element that selects the mode's own colours. */
export const themeModeAttribute = 'data-theme-mode';

/** The attribute Mantine reads to choose between its light and dark components. */
export const schemeAttribute = 'data-mantine-color-scheme';

/**
 * Reads a stored value as a mode.
 * @param value - What local storage returned, which is null when nothing was stored.
 * @returns The mode, or undefined when the value is absent or not a mode.
 */
export function parseMode(value: string | null): ThemeMode | undefined {
  return themeModes.find((mode) => mode === value);
}

/**
 * The mode after this one, wrapping from the last back to the first.
 * @param mode - The current mode.
 * @returns The next mode in the cycle.
 */
export function nextMode(mode: ThemeMode): ThemeMode {
  const index = themeModes.indexOf(mode);

  return themeModes[(index + 1) % themeModes.length] ?? 'auto';
}

/**
 * The colour scheme a mode puts the page in.
 * @param mode - The chosen mode.
 * @param prefersDark - Whether the operating system prefers a dark scheme, which only the auto mode follows.
 * @returns The scheme.
 */
export function schemeFor(mode: ThemeMode, prefersDark: boolean): ColourScheme {
  if (mode === 'auto') {
    return prefersDark ? 'dark' : 'light';
  }

  return mode === 'black' || mode === 'dark' ? 'dark' : 'light';
}

/**
 * Puts the stored mode on the root element: the mode's own attribute and the scheme attribute. It runs in the page's head before the first paint, so it uses only browser globals and no import, and it is also what the control calls after a change.
 */
export function applyStoredMode(): void {
  const stored = window.localStorage.getItem('site-theme-mode');
  const modes = ['auto', 'black', 'dark', 'light', 'white'];
  const mode = modes.includes(stored ?? '') ? (stored ?? 'auto') : 'auto';
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = mode === 'black' || mode === 'dark' || (mode === 'auto' && prefersDark);
  document.documentElement.setAttribute('data-theme-mode', mode);
  document.documentElement.setAttribute('data-mantine-color-scheme', dark ? 'dark' : 'light');
}

/** The inline script for the head. It is the same function the control uses, so the two cannot disagree about what a stored mode means. */
export const themeScript = `(${applyStoredMode.toString()})()`;

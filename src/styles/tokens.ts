/**
 * One palette for the site's styles and the widgets' static SVG output. It is white, Tailwind greys and one teal accent. Every text colour meets WCAG AA (4.5:1) on every page colour its scheme paints, which `test/token-contrast.unit.test.ts` checks, so the light muted grey is a darker step than the dark one. The dark background is Mantine's own dark body colour, so the page behind the header and sticky titles, which use this token, is the same colour as the surfaces that sit on it.
 */
export const tokens = {
  dark: { accent: '#3bbab1', background: '#242424', muted: '#9ca3af', selection: 'rgba(59, 186, 177, 0.25)', strong: '#f9fafb', text: '#e5e7eb' },
  light: { accent: '#15847d', background: '#ffffff', muted: '#4b5563', selection: 'rgba(21, 132, 125, 0.2)', strong: '#111827', text: '#1f2937' },
  /* The light mode's page colour, a step off white. The committed static figures keep light.background, so they do not change when the page does. */
  soft: { background: '#f5f5f4' },
  /* The two modes that only change the page colour: black is a true black beneath the dark tokens and white a pure white beneath the light ones. */
  black: { background: '#000000' },
  white: { background: '#ffffff' },
} as const;

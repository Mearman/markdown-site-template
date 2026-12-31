import { globalStyle } from '@vanilla-extract/css';

import { vars } from './theme.css';

globalStyle('figure.model', { margin: '1.5rem 0' });

/* The drawing takes its ink from the canvas's own colour, which the script reads, so it follows the theme. */
globalStyle('figure.model > .model-canvas', { aspectRatio: '4 / 3', background: vars.color.background, border: `1px solid ${vars.color.muted}`, borderRadius: '0.375rem', color: vars.color.accent, cursor: 'grab', display: 'block', touchAction: 'none', width: '100%' });

globalStyle('figure.model > .model-canvas:focus-visible', { outline: `2px solid ${vars.color.accent}`, outlineOffset: '2px' });

globalStyle('figure.model > figcaption', { color: 'var(--mantine-color-dimmed)', fontSize: '0.8125rem', lineHeight: 1.4, marginTop: '0.5rem' });

globalStyle('figure.model .model-description', { fontSize: '0.8125rem', margin: '0.25rem 0 0' });

import { globalStyle } from '@vanilla-extract/css';

import { vars } from './theme.css';

/* The terminal is the page's own surface and ink, so it follows every theme mode through the site tokens. */
globalStyle('figure.cast', { margin: '1.5rem 0' });

globalStyle('figure.cast > .cast-screen', { background: vars.color.background, border: `1px solid ${vars.color.muted}`, borderRadius: '0.375rem', color: vars.color.text, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8125rem', lineHeight: 1.45, margin: 0, maxHeight: '24rem', overflow: 'auto', padding: '0.75rem 1rem', whiteSpace: 'pre' });

globalStyle('figure.cast > .cast-screen:focus-visible', { outline: `2px solid ${vars.color.accent}`, outlineOffset: '2px' });

globalStyle('figure.cast > .cast-controls', { marginBottom: '0.5rem' });

globalStyle('figure.cast > .cast-controls button', { background: 'transparent', border: `1px solid ${vars.color.accent}`, borderRadius: '0.25rem', color: vars.color.accent, cursor: 'pointer', font: 'inherit', padding: '0.25rem 0.75rem' });

globalStyle('figure.cast > figcaption', { color: 'var(--mantine-color-dimmed)', fontSize: '0.8125rem', lineHeight: 1.4, marginTop: '0.5rem' });

/* With reduced motion requested the script adds no control; this keeps one from showing should it be present. */
globalStyle('figure.cast > .cast-controls', { '@media': { '(prefers-reduced-motion: reduce)': { display: 'none' } } });

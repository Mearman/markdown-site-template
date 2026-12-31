import { globalStyle } from '@vanilla-extract/css';

/* A Drive player scales to the reading column and keeps the 16:9 ratio of the frame's own width and height attributes. */
globalStyle('figure.video', { margin: '1.5rem 0' });

globalStyle('figure.video > iframe', { aspectRatio: '16 / 9', border: 0, display: 'block', height: 'auto', maxWidth: '100%', width: '100%' });

globalStyle('figure.video > figcaption', { color: 'var(--mantine-color-dimmed)', fontSize: '0.8125rem', lineHeight: 1.4, marginTop: '0.5rem' });

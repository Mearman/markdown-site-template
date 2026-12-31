import { globalStyle } from '@vanilla-extract/css';

/* Centres every flowchart figure inside the reading column without overriding the inline container-query display toggles, and styles an optional caption beneath it. */
globalStyle('figure.diagram', { margin: '1.5rem 0', textAlign: 'center' });

globalStyle('figure.diagram > svg', { display: 'block', marginInline: 'auto' });

globalStyle('figure.diagram > figcaption', { color: 'var(--mantine-color-dimmed)', fontSize: '0.8125rem', lineHeight: 1.4, marginTop: '0.5rem' });

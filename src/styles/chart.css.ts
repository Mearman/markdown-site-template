import { globalStyle } from '@vanilla-extract/css';

/* Keeps chart figures centred cleanly inside the reading column. */
globalStyle('figure.chart', { margin: '1.5rem 0' });

globalStyle('figure.chart > svg', { display: 'block', height: 'auto', maxWidth: '100%' });

/* The legend under a chart with several series: swatch and name pairs that wrap onto further lines rather than overflow a narrow column. */
globalStyle('figure.chart .chart-legend', { display: 'flex', flexWrap: 'wrap', gap: '0.25rem 1.25rem', listStyle: 'none', margin: '0.5rem 0 0', padding: 0 });

globalStyle('figure.chart .chart-legend li', { alignItems: 'center', display: 'flex', gap: '0.4rem', margin: 0 });

globalStyle('figure.chart .chart-legend svg', { flexShrink: 0 });

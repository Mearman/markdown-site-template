'use client';

import { createTheme } from '@mantine/core';
import type { MantineColorsTuple } from '@mantine/core';
import { themeToVars } from '@mantine/vanilla-extract';

/** The teal accent of the site (#15847d) as a ten-step Mantine palette, lightest first. */
export const teal: MantineColorsTuple = ['#e6f7f6', '#c9ebe9', '#9bd8d4', '#68c4be', '#3fb3ac', '#25a8a0', '#15847d', '#106d67', '#0b5752', '#05413d'];

/** The palette step links and primary controls use in each scheme: the darkest step that still reads as the accent while meeting WCAG AA on that scheme's page colours. */
export const primaryShade = { dark: 4, light: 7 } as const;

export const theme = createTheme({
  colors: { teal },
  fontFamily: 'var(--font-ubuntu), system-ui, sans-serif',
  headings: { fontWeight: '500' },
  primaryColor: 'teal',
  primaryShade,
});

export const vars = themeToVars(theme);

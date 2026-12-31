import { createGlobalTheme, globalStyle } from '@vanilla-extract/css';

import { tokens } from './tokens';

export const vars = createGlobalTheme(':root', {
  color: { accent: tokens.light.accent, background: tokens.soft.background, muted: tokens.light.muted, selection: tokens.light.selection, strong: tokens.light.strong, text: tokens.light.text },
  space: { column: '36rem', gap: '1.5rem', navWidth: '13rem' },
});

/* Mantine sets the colour scheme with a data attribute on the root; the tokens follow it so the two systems never disagree. */
globalStyle(':root[data-mantine-color-scheme="dark"]', {
  vars: {
    [vars.color.accent]: tokens.dark.accent,
    [vars.color.background]: tokens.dark.background,
    [vars.color.muted]: tokens.dark.muted,
    [vars.color.selection]: tokens.dark.selection,
    [vars.color.strong]: tokens.dark.strong,
    [vars.color.text]: tokens.dark.text,
  },
});

/* Black and white only change the page colour, over the dark and light tokens their scheme already selects. */
globalStyle(':root[data-theme-mode="black"]', { vars: { [vars.color.background]: tokens.black.background } });
globalStyle(':root[data-theme-mode="white"]', { vars: { [vars.color.background]: tokens.white.background } });

/* Mantine paints the page with its own body colour. Pointing it at the site's token keeps the page, the header bar and the sticky titles one colour in every mode; the tripled selector outranks Mantine's own rule, which is as specific as two, wherever the stylesheets are ordered. */
globalStyle(':root:root:root', { vars: { '--mantine-color-body': vars.color.background } });

globalStyle('body', { background: vars.color.background, color: vars.color.text, margin: 0 });

globalStyle('::selection', { background: vars.color.selection });

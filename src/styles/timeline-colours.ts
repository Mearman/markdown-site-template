/** The least WCAG 2 contrast for body text (AA, normal size) and for graphics that carry meaning (AA, non-text). */
export const minimumContrast = { graphic: 3, text: 4.5 } as const;

/**
 * Which colour token each part of the timeline is painted in, and whether it is text or a graphic, so the contrast test checks exactly the pairs the stylesheet uses.
 */
export const timelineColours = {
  date: { kind: 'text', token: 'text' },
  description: { kind: 'text', token: 'text' },
  dot: { kind: 'graphic', token: 'accent' },
  heading: { kind: 'text', token: 'strong' },
  quiet: { kind: 'text', token: 'text' },
  spine: { kind: 'graphic', token: 'accent' },
  tags: { kind: 'text', token: 'text' },
  title: { kind: 'text', token: 'strong' },
} as const satisfies Record<string, { readonly kind: keyof typeof minimumContrast; readonly token: 'accent' | 'muted' | 'strong' | 'text' }>;

'use client';

import type { OutlineEntry } from '../lib/trail';

import { useReadingPosition, useStickyHeadings } from './reading-position';

interface StickyHeadingsProps {
  /* The post's headings in document order. */
  readonly outline: readonly OutlineEntry[];
}

/**
 * Pins each section heading directly beneath the sticky title and keeps the address bar on the heading the reader has reached. It draws nothing, and lives apart from the minimap so the headings stick correctly on a page without one.
 * @param props - The post's headings in document order.
 * @returns Nothing: it only runs the effects.
 */
export function StickyHeadings(props: StickyHeadingsProps): null {
  const { current } = useReadingPosition(props.outline);
  useStickyHeadings(current);

  return null;
}

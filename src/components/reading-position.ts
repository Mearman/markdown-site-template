'use client';

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { fractionOf, hasReached, jumpTarget, pinOffset, tailSpace } from '../lib/trail';
import type { OutlineEntry } from '../lib/trail';

/**
 * A heading counts as reached once its top is above this many pixels from the top of the window: just under the sticky header and title, which is where a heading is pinned, so a heading that has been scrolled to by a link, a tick or a click on the bar sits exactly on the line.
 * @returns The distance in pixels.
 */
function readingLine(): number {
  const bar = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
  const title = document.querySelector<HTMLElement>('[data-sticky-title]')?.offsetHeight ?? 0;

  return bar + title;
}

/**
 * Runs a layout read with the section headings' pinning switched off, so every heading reports where it sits in the flow and not where it is pinned at the moment. Nothing paints in between, so the reader never sees the headings unpinned.
 * @param read - The measurement, which must only read layout.
 * @returns What the measurement returned.
 */
function inFlow<T>(read: () => T): T {
  const root = document.documentElement;
  root.dataset.measuring = '';
  try {
    return read();
  } finally {
    delete root.dataset.measuring;
  }
}

/**
 * Scrolls to a heading and puts it under the pinned title, wherever the reader is. The browser's fragment jump cannot be used for a heading that is already pinned, since it scrolls to where the heading is pinned now.
 * @param id - The heading's fragment id.
 */
export function jumpToHeading(id: string): void {
  const element = document.getElementById(id);
  if (element === null) {
    return;
  }
  const naturalTop = inFlow(() => element.getBoundingClientRect().top + window.scrollY);
  window.scrollTo({ top: jumpTarget(naturalTop, readingLine()) });
}

export interface ReadingPosition {
  /* The id of the last heading the reader has reached, or `undefined` before the first. */
  readonly current: string | undefined;
  /* How far through the article the reading line is, from 0 to 1. */
  readonly marker: number;
  /* Each heading's place along the article, from 0 to 1, measured on the same line as the marker so a tick and the marker meet when the heading reaches the reading line. */
  readonly ticks: ReadonlyMap<string, number>;
}

/** Reads each heading's place in the document, given the heading ids. */
type HeadingTops = (ids: readonly string[]) => ReadonlyMap<string, number>;

/**
 * Reads each heading's distance from the top of the document where it sits in the flow. A pinned heading reports where it is pinned, which moves with the scroll, so every heading the reader has passed would read as the same place and its tick would pile onto the marker; with the pinning switched off for the moment it takes to read them (no paint in between) each reports its own place.
 * @returns A reader that remembers its last measurement while the document's height and the window's width are the same.
 */
function headingTopsReader(): HeadingTops {
  let key = '';
  let remembered: ReadonlyMap<string, number> = new Map();

  return (ids) => {
    const layout = `${String(document.documentElement.scrollHeight)}x${String(window.innerWidth)}`;
    if (key === layout && remembered.size === ids.length) {
      return remembered;
    }
    const tops = inFlow(() => {
      const found = new Map<string, number>();
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element !== null) {
          found.set(id, element.getBoundingClientRect().top + window.scrollY);
        }
      }

      return found;
    });
    key = layout;
    remembered = tops;

    return tops;
  };
}

/** The custom property on the article that holds the room added after its last heading. */
const tailProperty = '--tail-space';

/**
 * Where the article's span lies on the page, in the coordinates the reading position uses: where it begins, and where the reading line is when the page is scrolled as far as it goes, so the marker reaches the end of the rail at the bottom of the page.
 * @returns The start and end, and the reading line's distance from the top of the window.
 */
function articleSpan(): { readonly end: number; readonly line: number; readonly start: number } {
  const line = readingLine();
  const start = (document.querySelector('article')?.getBoundingClientRect().top ?? 0) + window.scrollY;

  return { end: document.documentElement.scrollHeight - window.innerHeight + line, line, start };
}

/**
 * Whether the heading labels are showing because of a tap, and the means to close them again: any press outside the element, or Escape, closes them.
 * @param box - The element whose inside counts as not outside.
 * @returns Whether the names are open, and a setter for it.
 */
export function useTapReveal(box: Readonly<RefObject<HTMLElement | null>>): readonly [boolean, (value: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const onPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && box.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);

    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [box]);

  return [open, setOpen];
}

/**
 * Gives the article the room it needs after its last heading, so the last heading can scroll to the reading line like every other: without it a heading in the last screenful has no scroll position of its own, the marker sits at the end of the rail whichever of them the reader opened, and the ticks have to be faked.
 * @param ids - The headings' ids in document order.
 * @param tops - Each heading's distance from the top of the document where it sits in the flow.
 * @returns True when the room changed, so the layout the position is measured on has moved.
 */
function fillTail(ids: readonly string[], tops: ReadonlyMap<string, number>): boolean {
  const article = document.querySelector('article');
  const last = tops.get(ids.at(-1) ?? '');
  if (article === null || last === undefined) {
    return false;
  }
  const had = Number.parseFloat(article.style.getPropertyValue(tailProperty)) || 0;
  const wanted = Math.ceil(tailSpace(window.innerHeight, readingLine(), document.documentElement.scrollHeight - had, last));
  if (wanted === had) {
    return false;
  }
  article.style.setProperty(tailProperty, `${String(wanted)}px`);

  return true;
}

function measure(outline: readonly OutlineEntry[], readTops: HeadingTops): ReadingPosition {
  const { end, line, start } = articleSpan();
  const ticks = new Map<string, number>();
  let current: string | undefined;
  let reached = true;
  const naturalTops = readTops(outline.map((entry) => entry.id));
  for (const entry of outline) {
    const natural = naturalTops.get(entry.id);
    if (natural === undefined) {
      continue;
    }
    ticks.set(entry.id, fractionOf(natural, start, end));
    reached = reached && hasReached(natural - window.scrollY, line);
    if (reached) {
      current = entry.id;
    }
  }

  return { current, marker: fractionOf(window.scrollY + line, start, end), ticks };
}

/**
 * Follows the reader down an article: which heading they have reached and how far through the article that is, re-read on every scroll and resize. The first read also makes room after the last heading and, where the address names a heading, scrolls to it again, since the browser's own jump to it ran before there was room.
 * @param outline - The article's headings in document order.
 * @returns The current position, kept up to date.
 */
export function useReadingPosition(outline: readonly OutlineEntry[]): ReadingPosition {
  const [position, setPosition] = useState<ReadingPosition>({ current: undefined, marker: 0, ticks: new Map() });
  useEffect(() => {
    let frame = 0;
    let target = decodeURIComponent(window.location.hash.slice(1));
    const readTops = headingTopsReader();
    const ids = outline.map((entry) => entry.id);
    const update = (): void => {
      if (fillTail(ids, readTops(ids)) && ids.includes(target)) {
        jumpToHeading(target);
      }
      target = '';
      setPosition(measure(outline, readTops));
    };
    const onChange = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    window.addEventListener('scroll', onChange, { passive: true });
    window.addEventListener('resize', onChange);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onChange);
      window.removeEventListener('resize', onChange);
    };
  }, [outline]);

  return position;
}

/**
 * Keeps the page's pieces that depend on the sticky title's height in step with it: writes the title's height to `--sticky-title-height` on the article, which pins each section heading directly beneath the title however many lines it wraps to, and keeps the address bar on the heading the reader has reached.
 * @param current - The id of the heading the reader has reached, or `undefined` before the first.
 */
export function useStickyHeadings(current: string | undefined): void {
  useEffect(() => {
    const title = document.querySelector<HTMLElement>('[data-sticky-title]');
    const article = title?.closest('article');
    if (title === null || article === null || article === undefined) {
      return undefined;
    }
    /* A citation jumps to the references and back to its own section. The two headings can wrap to different heights. */
    const write = (heading: Element): void => {
      const { height } = heading.getBoundingClientRect();
      if (heading === title) {
        article.style.setProperty('--sticky-title-height', `${String(pinOffset(height))}px`);
      } else {
        heading.parentElement?.style.setProperty('--sticky-section-height', `${String(height)}px`);
      }
    };
    const observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        write(target);
      }
    });
    const headings = article.querySelectorAll('[data-heading-section] > :is(h2, h3, h4), section[data-footnotes] > h2');
    for (const heading of [title, ...headings]) {
      write(heading);
      observer.observe(heading);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  /* The address names the heading the reader opened, and the first run of this effect comes before anything has found where they are, so it must not rewrite the address to the top of the article. */
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;

      return;
    }
    /* replaceState, not a hash assignment: following the scroll must not fill the back button with one entry per heading. */
    const base = `${window.location.pathname}${window.location.search}`;
    const target = `${base}${current === undefined ? '' : `#${current}`}`;
    if (`${base}${window.location.hash}` !== target) {
      window.history.replaceState(window.history.state, '', target);
    }
  }, [current]);
}

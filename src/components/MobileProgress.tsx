'use client';

import { Box, Collapse, NavLink, Progress, UnstyledButton } from '@mantine/core';
import { useRef } from 'react';
import type { ReactElement } from 'react';

import type { OutlineEntry } from '../lib/trail';
import { mobileFill, mobileHost, mobileMarker, mobileNames, mobileNamesList, mobileTick, mobileToggle, mobileTrack } from '../styles/layout.css';

import { jumpToHeading, useReadingPosition, useTapReveal } from './reading-position';

interface MobileProgressProps {
  /* The post's headings in document order. */
  readonly outline: readonly OutlineEntry[];
}

/* Fractions of the article are drawn as percentages. */
const percent = 100;

/* How far each level of the narrow-window list is indented, in rem. */
const indentRem = 0.875;

/**
 * Progress through the article, laid out across the width of a narrow window for a browser that cannot draw the CSS minimap (a stylesheet rule hides it where the minimap is drawn): a thin bar under the header with a tick for each heading and a marker at the current position. Tapping the bar opens a list of the headings beneath it, which fades and slides in, each a link, with the current one marked.
 * @param props - The component props, holding the post's headings in document order.
 * @returns The bar and its list of names, or nothing for a post with no headings.
 */
export function MobileProgress(props: MobileProgressProps): ReactElement | null {
  const { outline } = props;
  const { current, marker, ticks } = useReadingPosition(outline);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useTapReveal(box);
  if (outline.length === 0) {
    return null;
  }

  return (
    <div data-progress-mobile-box="" ref={box} style={{ display: 'contents' }}>
      <Box className={mobileHost} data-progress-mobile="">
        <Progress.Root aria-hidden className={mobileTrack} size="xs" transitionDuration={0}>
          <Progress.Section aria-label="Progress through this post" className={mobileFill} value={marker * percent} withAria={false} />
        </Progress.Root>
        <span className={mobileMarker} style={{ left: `${String(marker * percent)}%` }} />
        {outline.map((entry) => (
          <span
            aria-hidden
            className={mobileTick}
            data-current={entry.id === current}
            data-depth={entry.depth}
            data-progress-tick={entry.id}
            key={entry.id}
            style={{ left: `${String((ticks.get(entry.id) ?? 0) * percent)}%` }}
          />
        ))}
        <UnstyledButton
          aria-controls="progress-names"
          aria-expanded={open}
          aria-label="Headings in this post"
          className={mobileToggle}
          data-progress-toggle=""
          onClick={() => {
            setOpen(!open);
          }}
        />
      </Box>
      <Box className={mobileNames} id="progress-names">
        <Collapse expanded={open} keepMountedMode="display-none" transitionDuration={180}>
          <nav aria-label="Headings" className={mobileNamesList}>
            {outline.map((entry) => (
              <NavLink
                active={entry.id === current}
                aria-current={entry.id === current ? 'location' : undefined}
                component="a"
                data-progress-name={entry.id}
                href={`#${entry.id}`}
                key={entry.id}
                label={entry.text}
                onClick={(event) => {
                  event.preventDefault();
                  setOpen(false);
                  jumpToHeading(entry.id);
                }}
                style={{ paddingLeft: `${String((entry.depth - 2) * indentRem)}rem` }}
                variant="subtle"
              />
            ))}
          </nav>
        </Collapse>
      </Box>
    </div>
  );
}

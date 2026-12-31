import { Typography } from '@mantine/core';
import type { ReactElement } from 'react';

import { headingItems, itemPlaces, minimapDrawing } from '../lib/minimap-css';
import type { MinimapItem } from '../lib/minimap-css';
import type { OutlineEntry } from '../lib/trail';
import { cssCopy, cssCopyFrame, cssItem, cssItems, cssLabel, cssLabelBox, cssMinimap, cssMover, cssPlace, cssStrip, cssTap, cssTapState, cssViewPlace, cssViewSlice, itemPlaceNames, slicePlaces } from '../styles/minimap-css.css';

/** The id of the popover that holds whether the strip has been tapped open. */
const tapState = 'minimap-css-open';

interface MinimapCssProps {
  /* The article body as rendered. */
  readonly html: string;
  /* The article's navigable headings in document order. */
  readonly outline: readonly OutlineEntry[];
}

/**
 * The minimap drawn with no script: a copy of the article's rendered body laid out unseen, and over it one bar for each block and each heading of the outline, placed at that element's own place in the copy by anchor positioning. The bars are one run of siblings in document order, so pointing at one swells the bars either side of it by how many headings away they are, along one smooth curve, and opens the strip. The same elements are drawn shut and open: while opening, the blocks squash together and slide in wider to make room for the labels, and each heading's line grows into its label, which links to it. The heading bars are the outline's links, so the keyboard reaches them and focus opens the strip as the pointer does. Where nothing hovers, a tap on the strip opens it, a tap on a heading goes there and a tap anywhere else shuts it. Nothing in it measures anything or runs in the browser.
 * @param props - The article body and its outline.
 * @returns The minimap.
 */
export function MinimapCss(props: MinimapCssProps): ReactElement {
  const { html, outline } = props;
  const drawing = minimapDrawing(html, outline);
  const headings = headingItems(drawing.items);
  /* The lengths a slice compares with the part in view: a block's own top and bottom, and for a heading where it is and where the next one ends its section, or the strip's end after the last. */
  const span = (item: MinimapItem): Record<string, string> => {
    if (item.kind === 'block') {
      return { [slicePlaces.from]: `anchor(${item.anchor} top)`, [slicePlaces.to]: `anchor(${item.anchor} bottom)` };
    }
    const next = headings[headings.findIndex((heading) => heading.anchor === item.anchor) + 1];

    return { [slicePlaces.from]: `anchor(${item.anchor} center)`, [slicePlaces.to]: next === undefined ? '100%' : `anchor(${next.anchor} top)` };
  };

  return (
    <div className={cssMinimap} data-css-minimap="" data-pagefind-ignore="">
      <style>{itemPlaces(drawing.items, `.${cssItems}`, itemPlaceNames)}</style>
      <nav aria-label="Outline" className={cssStrip}>
        <button aria-label="Show the outline" className={cssTap} popoverTarget={tapState} type="button" />
        <div className={cssTapState} id={tapState} popover="auto" />
        <div className={cssCopyFrame} inert>
          <Typography>
            <div className={cssCopy} dangerouslySetInnerHTML={{ __html: drawing.html }} />
          </Typography>
        </div>
        <div className={cssItems}>
          {drawing.items.map((item) => (
            <span className={cssPlace} data-kind={item.kind} key={item.anchor} style={{ positionAnchor: item.anchor }}>
              <span className={cssMover}>{item.kind === 'heading' ? <a aria-label={item.entry.text} className={cssItem} data-kind="heading" href={`#${item.section ?? item.entry.id}`} /> : <span className={cssItem} data-kind="block" />}</span>
            </span>
          ))}
          {/* The labels follow every item: `itemPlaces` addresses them by their position as the children of this group. They are what is drawn and what the pointer chooses; the heading bars are the outline's links. */}
          {headings.map((heading) => (
            <span className={cssPlace} data-kind="heading" data-minimap-label="" key={heading.entry.id} style={{ positionAnchor: heading.anchor }}>
              <span className={cssMover}>
                <a aria-hidden="true" className={cssLabel} href={`#${heading.section ?? heading.entry.id}`} tabIndex={-1}>
                  <span className={cssLabelBox}>{heading.entry.text}</span>
                </a>
              </span>
            </span>
          ))}
          {/* One slice of the tint over the part in view for each item, in the items' order, which `itemPlaces` addresses them by. */}
          {drawing.items.map((item) => (
            <span aria-hidden="true" className={cssViewPlace} data-kind={item.kind} key={item.anchor} style={{ positionAnchor: item.anchor, ...span(item) }}>
              <span className={cssMover}>
                <span className={cssViewSlice} data-kind={item.kind} />
              </span>
            </span>
          ))}
        </div>
      </nav>
    </div>
  );
}

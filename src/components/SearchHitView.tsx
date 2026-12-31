import { Mark } from '@mantine/core';
import type { ReactElement } from 'react';

import type { SearchHit } from '../lib/pagefind';
import { searchExcerpt, searchExcerptWrapped, searchHeading, searchKind } from '../styles/layout.css';

interface SearchHitViewProps {
  readonly hit: SearchHit;
  /* Whether the excerpt wraps over several lines, as it does where there is room, rather than being cut to one. */
  readonly wrap?: boolean;
}

/**
 * The inside of one search result: its title with its kind, and the excerpt with the matched words marked. The header field and the search page both show a result this way.
 * @param props - The result and whether its excerpt wraps.
 * @returns The result's title line and excerpt.
 */
export function SearchHitView(props: SearchHitViewProps): ReactElement {
  return (
    <>
      <span className={searchHeading}>
        <span>{props.hit.title}</span>
        <span className={searchKind}>{props.hit.kind}</span>
      </span>
      <span className={props.wrap === true ? searchExcerptWrapped : searchExcerpt}>
        {props.hit.excerpt.map((piece, position) => (piece.match ? <Mark key={position}>{piece.text}</Mark> : piece.text))}
      </span>
    </>
  );
}

import type { ReactElement } from 'react';

import { layoutTitle } from '../lib/og';
import type { OgCard } from '../lib/og';

interface OgCardViewProps {
  readonly card: OgCard;
  readonly colours: { readonly accent: string; readonly background: string; readonly muted: string; readonly strong: string };
  readonly siteName: string;
}

/**
 * The markup of a generated OpenGraph image, in the flexbox subset `ImageResponse` renders: the title wrapped by {@link layoutTitle}, the site name and, for a dated page, its date.
 * @param props - The card content, the colours and the site name.
 * @returns The element tree to render to an image.
 */
export function OgCardView(props: OgCardViewProps): ReactElement {
  const { card, colours } = props;
  const { fontSize, lines } = layoutTitle(card.title);

  return (
    <div style={{ background: colours.background, color: colours.strong, display: 'flex', flexDirection: 'column', fontFamily: 'Ubuntu', height: '100%', justifyContent: 'space-between', padding: 80, width: '100%' }}>
      <div style={{ background: colours.accent, display: 'flex', height: 8, width: 120 }} />
      <div style={{ display: 'flex', flexDirection: 'column', fontSize, lineHeight: 1.15 }}>
        {lines.map((line, index) => (
          <div key={index} style={{ display: 'flex' }}>
            {line}
          </div>
        ))}
      </div>
      <div style={{ alignItems: 'baseline', display: 'flex', fontSize: 36, justifyContent: 'space-between' }}>
        <div style={{ display: 'flex' }}>
          {props.siteName}
          <span style={{ color: colours.accent }}>.</span>
        </div>
        {card.date === undefined ? null : <div style={{ color: colours.muted, display: 'flex' }}>{card.date}</div>}
      </div>
    </div>
  );
}

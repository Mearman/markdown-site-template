import { Anchor, Title } from '@mantine/core';
import { UilGithubAlt } from '@iconscout/react-unicons';
import type { ReactElement } from 'react';

import { listOpenAttribute, listOpenId, timelineAddressScript } from '../lib/timeline-address';
import { siteConfig } from '../site.config';
import { heroMarker, siteName } from '../lib/site-name';
import { timelineUrl } from '../lib/timeline';
import type { TimelineYear } from '../lib/timeline';
import { accent, handle, homeColumn, name, stickyTitle, tagline, titleLink } from '../styles/layout.css';
import { atHome, listOpen } from '../styles/timeline.css';

import { Fold, Timeline } from './Timeline';

interface HomeTimelineProps {
  /* Which of the two addresses the page is served at. */
  readonly at: 'home' | 'timeline';
  /* How many of the newest events show before the page is scrolled. */
  readonly recent: number;
  readonly tagLabel: (tag: string) => string;
  readonly years: readonly TimelineYear[];
}

/**
 * The one document behind both `/` and `/timeline/`: the introduction, then the newest events as a short list that scrolling opens into the whole timeline. At `/` it starts at the top and at `/timeline/` it starts where the list is open, so scrolling runs from either to the other.
 * @param props - The address, the length of the short list, the years of the timeline and how to label a tag.
 * @returns The page body.
 */
export function HomeTimeline(props: HomeTimelineProps): ReactElement {
  const listed = props.at === 'timeline';
  /* The page's one level-one heading is the name at `/` and the list's title at `/timeline/`. */
  const Name = listed ? 'p' : 'h1';

  return (
    <div className={homeColumn}>
      {/* The hero heading is placed to the pixel under the header's own copy of the name, so it keeps its own element and styles, which a Mantine Title's margins and sizes would move. */}
      <Name className={name} {...heroMarker}>
        {siteName}
        <span className={accent}>.</span>
      </Name>
      <span className={handle}>@{siteConfig.github}</span>
      <h2 className={tagline}>{siteConfig.tagline}</h2>
      <Anchor aria-label="GitHub" href={`https://github.com/${siteConfig.github}`} rel="noopener" target="_blank" title="GitHub">
        <UilGithubAlt aria-hidden size={28} />
      </Anchor>
      {/* With scripts off, a refresh to a fragment of the same page scrolls there in every browser without loading it again. */}
      {listed ? (
        <noscript>
          <meta content={`0;url=#${listOpenId}`} httpEquiv="refresh" />
        </noscript>
      ) : null}
      <span aria-hidden className={listOpen} id={listOpenId} {...{ [listOpenAttribute]: '' }} />
      <div className={listed ? undefined : atHome}>
        <Timeline
          heading={
            <div className={stickyTitle} data-home-heading="">
              <Fold>
                <Title m={0} order={listed ? 1 : 2} size="h1">
                  <Anchor c="inherit" className={titleLink} href={timelineUrl} inherit>
                    Timeline
                  </Anchor>
                </Title>
              </Fold>
            </div>
        }
        of="events"
        recent={props.recent}
        tagLabel={props.tagLabel}
        years={props.years}
      />
      </div>
      <script dangerouslySetInnerHTML={{ __html: timelineAddressScript({ path: '/', title: siteName }, { path: timelineUrl, title: 'Timeline' }) }} />
    </div>
  );
}

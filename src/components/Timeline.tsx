import { Anchor } from '@mantine/core';
import type { ReactElement, ReactNode } from 'react';

import { periodLabel } from '../lib/archive';
import type { QuietYears, TimelineYear } from '../lib/timeline';
import { entries, entry, entryDate, entryDescription, entryMore, entryStep, entryTags, entryTitle, fold, foldBody, months, monthHeading, openingTimeline, quiet, timeline, year, yearHeading } from '../styles/timeline.css';

interface TimelineProps {
  /* The page's level-one heading, which the caller links to the page's own address. */
  readonly heading: ReactNode;
  /* How a tag reads as secondary text: a topic by its name, a plain tag with a leading `#`. */
  readonly tagLabel: (tag: string) => string;
  readonly years: readonly TimelineYear[];
  /* How many of the newest events, not counting updates, show before the page is scrolled; updates then wait for the scroll too. Undefined shows every event from the start. */
  readonly recent?: number | undefined;
  /* What the timeline holds: posts alone, which search indexes as the posts page, or every event. */
  readonly of: 'events' | 'posts';
}

interface FoldProps {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}

/**
 * A block that can be closed to no height and opened again as the page scrolls.
 * @param props - What the block holds and any class to add to it.
 * @returns The block.
 */
export function Fold(props: FoldProps): ReactElement {
  return (
    <div className={props.className === undefined ? fold : `${fold} ${props.className}`}>
      <div className={foldBody}>{props.children}</div>
    </div>
  );
}

/* Marks an element that holds only posts the short list leaves out until the page is scrolled. */
function later(isLater: boolean): { readonly 'data-later'?: '' } {
  return isLater ? { 'data-later': '' } : {};
}

function stepClass(step: number): string {
  const name = entryStep[step];
  if (name === undefined) {
    throw new Error(`no spacing class for step ${String(step)}`);
  }

  return name;
}

function quietText(gap: QuietYears, of: TimelineProps['of']): string {
  return gap.from === gap.to ? `No ${of} in ${gap.from}` : `No ${of} from ${gap.from} to ${gap.to}`;
}

/**
 * Events on a vertical spine, newest first: a heading for each year and month that has any, a dot on the spine for each event with room above it, or above its month heading for a month's newest, that grows with the time since the newer event, and a dashed stretch naming the years with none. Everything is server-rendered markup, so it reads and navigates the same with scripts off. An update of a post is marked apart from the rest and, on a wide window, stands on the other side of the spine. With `recent`, stylesheets alone show only that many events other than updates as a short list and open it into the whole timeline as the page scrolls. Each post carries the same view-transition name on every timeline, so moving between two of them carries the posts across.
 * @param props - The heading, what the timeline holds, its years, how to label a tag and how many events show at first.
 * @returns The timeline.
 */
export function Timeline(props: TimelineProps): ReactElement {
  const events = props.years.flatMap((y) => y.months.flatMap((m) => m.entries.map((e) => e.event)));
  const listed = new Set(events.filter((event) => event.kind !== 'Update').slice(0, props.recent));
  const held = new Set(props.recent === undefined ? [] : events.filter((event) => !listed.has(event)).map((event) => event.id));

  return (
    <div {...(props.recent === undefined ? {} : { className: openingTimeline })} {...(props.of === 'posts' ? { 'data-pagefind-body': '', 'data-pagefind-meta': 'kind:posts' } : {})}>
      {props.heading}
      {props.years.length === 0 ? (
        <p>No {props.of} yet.</p>
      ) : (
        <ol aria-label={props.of === 'posts' ? 'Posts by year' : 'Events by year'} className={timeline}>
          {props.years.map((y) => (
            <li aria-labelledby={`year-${y.key}`} className={year} key={y.key} {...later(y.months.every((m) => m.entries.every((e) => held.has(e.event.id))))}>
              {y.quietAfter === undefined ? null : (
                <Fold>
                  <p className={quiet}>{quietText(y.quietAfter, props.of)}</p>
                </Fold>
              )}
              <Fold>
                <h2 className={yearHeading} id={`year-${y.key}`}>
                  <time dateTime={y.key}>{y.key}</time>
                </h2>
              </Fold>
              <ol className={months}>
                {y.months.map((m) => (
                  /* The room for the gap before a month's newest post goes above the month heading, so the heading stays with the post beneath it. */
                  <li className={stepClass(m.step)} key={m.key} {...later(m.entries.every((e) => held.has(e.event.id)))}>
                    <Fold>
                      <h3 className={monthHeading}>
                        <time dateTime={m.key}>{m.label}</time>
                      </h3>
                    </Fold>
                    <ol className={entries}>
                      {m.entries.map((e, index) => (
                        <li className={index === 0 ? entry : `${entry} ${stepClass(e.step)}`} data-kind={e.event.kind} data-step={e.step} key={e.event.id} {...later(held.has(e.event.id))} {...(e.event.post === undefined ? {} : { style: { viewTransitionClass: 'timeline-post', viewTransitionName: `post-${e.event.post}` } })}>
                          <Fold>
                            <article>
                              <h4 className={entryTitle}>
                                <Anchor c="inherit" href={e.event.href} inherit underline="hover">{e.event.title}</Anchor>
                              </h4>
                              <span className={entryDate}>
                                <time dateTime={e.event.date}>{periodLabel(e.event.date)}</time>
                                {e.event.kind === undefined ? null : ` · ${e.event.kind}`}
                              </span>
                              <Fold className={entryMore}>
                                {e.event.description === undefined ? null : <p className={entryDescription}>{e.event.description}</p>}
                                {e.event.tags.length === 0 ? null : <p className={entryTags}>{e.event.tags.map(props.tagLabel).join(' · ')}</p>}
                              </Fold>
                            </article>
                          </Fold>
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

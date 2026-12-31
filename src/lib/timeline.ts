import { periodLabel } from './archive';
import type { TimelineEvent } from './events';

/** The site path of the timeline of every event. */
export const timelineUrl = '/timeline/';

/** The largest spacing step, so a long silence between two events never pushes the next one more than a few lines down; the years without any are named in a marker instead. */
export const maxSpacingStep = 8;

const millisecondsPerDay = 86_400_000;

/* A date to the day, or to the month alone, which counts as the month's first day when gaps are measured. */
const datePattern = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/;

/**
 * One event on the timeline, with the room above it that stands for the time since the newer event before it.
 */
export interface TimelineEntry {
  readonly event: TimelineEvent;
  /* Whole days between this event and the newer one above it; undefined for the newest. */
  readonly daysSinceNewer: number | undefined;
  /* `spacingStep(daysSinceNewer)`, or 0 for the newest event. */
  readonly step: number;
}

/** A month that has events, newest first. */
export interface TimelineMonth {
  /* `YYYY-MM`. */
  readonly key: string;
  /* `December 2026`. */
  readonly label: string;
  readonly entries: readonly TimelineEntry[];
  /* The spacing step of the month's newest event, which the view puts above the month heading. */
  readonly step: number;
}

/** The calendar years between two years that have events, none of which has one. */
export interface QuietYears {
  /* The earliest and latest year without events, equal when only one year is quiet. */
  readonly from: string;
  readonly to: string;
}

/** A year that has events, newest month first. */
export interface TimelineYear {
  /* `YYYY`. */
  readonly key: string;
  readonly months: readonly TimelineMonth[];
  /* The years without events between this year and the newer year above it; undefined when they are consecutive or this is the newest year. */
  readonly quietAfter: QuietYears | undefined;
}

/**
 * The spacing step for the time between two neighbouring events: 0 for events on the same day, then one step more each time the gap doubles, capped at `maxSpacingStep`, so the spine shows rhythm without leaving screens of blank space between events years apart.
 * @param days - Whole days between the two events, never negative.
 * @returns An integer from 0 to `maxSpacingStep`.
 * @throws Error - when `days` is negative or not an integer.
 */
export function spacingStep(days: number): number {
  if (!Number.isInteger(days) || days < 0) {
    throw new Error(`a gap between events is a whole number of days, not ${String(days)}`);
  }
  if (days === 0) {
    return 0;
  }

  return Math.min(maxSpacingStep, 1 + Math.floor(Math.log2(days)));
}

function dayNumber(date: string): number {
  const match = datePattern.exec(date);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new Error(`${date} is not a YYYY-MM-DD or YYYY-MM date`);
  }

  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3] ?? '1')) / millisecondsPerDay;
}

/**
 * Lays dated events out as a timeline: years, then months, then events, newest first throughout, each with the spacing that stands for the time since the newer event above it.
 * @param events - The events to place; the order they come in does not matter.
 * @returns The years that have events, newest first, or an empty list when there are none.
 * @throws Error - when a date is neither `YYYY-MM-DD` nor `YYYY-MM`.
 */
export function buildTimeline(events: readonly TimelineEvent[]): readonly TimelineYear[] {
  /* Newest first, and within a day posts, then updates, then the rest, each by address, so the order never depends on the order the files were read. A date to the month alone follows that month's days. */
  const rank = (event: TimelineEvent): number => (event.kind === undefined ? 0 : event.kind === 'Update' ? 1 : 2);
  const dated = [...events].sort((a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b) || a.id.localeCompare(b.id));
  const years: { key: string; months: { key: string; entries: TimelineEntry[] }[] }[] = [];
  let newer: string | undefined;
  for (const event of dated) {
    const { date } = event;
    const daysSinceNewer = newer === undefined ? undefined : dayNumber(newer) - dayNumber(date);
    const entry: TimelineEntry = { daysSinceNewer, event, step: daysSinceNewer === undefined ? 0 : spacingStep(daysSinceNewer) };
    newer = date;
    const yearKey = date.slice(0, 'YYYY'.length);
    const monthKey = date.slice(0, 'YYYY-MM'.length);
    let year = years.at(-1);
    if (year?.key !== yearKey) {
      year = { key: yearKey, months: [] };
      years.push(year);
    }
    let month = year.months.at(-1);
    if (month?.key !== monthKey) {
      month = { entries: [], key: monthKey };
      year.months.push(month);
    }
    month.entries.push(entry);
  }

  return years.map((year, index) => {
    const above = years[index - 1];
    const gap = above === undefined ? 0 : Number(above.key) - Number(year.key) - 1;

    return {
      key: year.key,
      months: year.months.map((month) => {
        const [newest] = month.entries;
        if (newest === undefined) {
          throw new Error(`the month ${month.key} has no events`);
        }

        return { entries: month.entries, key: month.key, label: periodLabel(month.key), step: newest.step };
      }),
      quietAfter: gap === 0 ? undefined : { from: String(Number(year.key) + 1), to: String(Number(year.key) + gap) },
    };
  });
}

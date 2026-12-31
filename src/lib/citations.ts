import { Cite } from '@citation-js/core';
import '@citation-js/plugin-csl';
import { z } from 'zod';

import { isWaybackReplay } from './wayback';

const minYear = 1500;
const maxYear = 2100;
const minMonth = 1;
const maxMonth = 12;
const minDay = 1;
const fullDateLength = 3;
const yearDigits = 4;
const monthDayDigits = 2;
const monthIndexOffset = 1;
const firstDayOfMonth = 1;

const ieeeMonths: readonly string[] = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'];
const fullMonths: readonly string[] = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** A CSL calendar date with year, optional month (1-12) and optional day (1-31). */
export type DateParts = readonly [number] | readonly [number, number] | readonly [number, number, number];

function isValidCalendarDate(parts: readonly number[]): parts is DateParts {
  const [year, month, day] = parts;
  if (year === undefined || !Number.isInteger(year) || year < minYear || year > maxYear) {
    return false;
  }
  if (parts.length === 1) {
    return true;
  }
  if (month === undefined || !Number.isInteger(month) || month < minMonth || month > maxMonth) {
    return false;
  }
  if (parts.length === 2) {
    return true;
  }
  if (parts.length !== fullDateLength || day === undefined || !Number.isInteger(day) || day < minDay) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - monthIndexOffset, day));

  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - monthIndexOffset && probe.getUTCDate() === day;
}

const datePartsTuple = z
  .array(z.number().int())
  .min(1)
  .max(fullDateLength)
  .refine(isValidCalendarDate, { error: 'must be a valid calendar date [YYYY], [YYYY, MM] or [YYYY, MM, DD]' });

const name = z.looseObject({ family: z.string().min(1).optional(), given: z.string().optional(), literal: z.string().optional() });
const issued = z.looseObject({ 'date-parts': z.tuple([datePartsTuple]) });
const httpUrl = z
  .url()
  .refine((value) => /^https?:\/\//iu.test(value), { error: 'must use http or https scheme' });
const sourceUrl = httpUrl.refine((value) => !isWaybackReplay(value), { error: 'must be the original URL, not a Wayback Machine snapshot; put snapshots in archive' });

/**
 * CSL JSON, the structured form Zotero and citation tools export, extended with an optional `archive` snapshot URL.
 */
export const reference = z.looseObject({
  DOI: z.string().min(1).optional(),
  URL: sourceUrl.optional(),
  archive: httpUrl.optional(),
  author: z.array(name).optional(),
  'container-title': z.string().min(1).optional(),
  id: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/u),
  issue: z.union([z.string().min(1), z.number()]).optional(),
  issued: issued.optional(),
  note: z.string().min(1).optional(),
  page: z.string().min(1).optional(),
  publisher: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  'title-short': z.string().min(1).optional(),
  type: z.string().min(1),
  volume: z.union([z.string().min(1), z.number()]).optional(),
});

export type Reference = z.output<typeof reference>;
export type ReferenceAuthor = z.output<typeof name>;

/**
 * Validates a parsed `data/references.json`.
 * @param raw - The parsed JSON.
 * @returns The references in file order.
 * @throws ZodError - when an entry is not valid CSL JSON, or Error when two entries share an id.
 */
export function parseReferences(raw: unknown): readonly Reference[] {
  const entries = z.array(reference).parse(raw);
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) {
      throw new Error(`reference id ${entry.id} is defined more than once`);
    }
    seen.add(entry.id);
  }

  return entries;
}

interface IssuedEntry {
  readonly issued?: { readonly 'date-parts': readonly [DateParts] } | undefined;
}

/**
 * Extracts validated date parts from a reference's `issued` field.
 * @param entry - A reference or partial entry carrying optional `issued`.
 * @returns The `DateParts` tuple, or `undefined` when undated.
 */
export function datePartsOf(entry: IssuedEntry): DateParts | undefined {
  return entry.issued?.['date-parts'][0];
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/**
 * Formats date parts as ISO `YYYY`, `YYYY-MM` or `YYYY-MM-DD`.
 * @param parts - The calendar date parts.
 * @returns ISO-formatted date string.
 */
export function formatDateParts(parts: DateParts): string {
  const [year, month, day] = parts;
  if (month === undefined) {
    return pad(year, yearDigits);
  }
  if (day === undefined) {
    return `${pad(year, yearDigits)}-${pad(month, monthDayDigits)}`;
  }

  return `${pad(year, yearDigits)}-${pad(month, monthDayDigits)}-${pad(day, monthDayDigits)}`;
}

/**
 * Formats date parts in IEEE display style (`1985`, `May 2021`, `Dec. 18, 2026`).
 * @param parts - The calendar date parts.
 * @returns Human-readable IEEE date string.
 */
export function formatDisplayDate(parts: DateParts): string {
  const [year, month, day] = parts;
  if (month === undefined) {
    return String(year);
  }
  const monthName = ieeeMonths[month - monthIndexOffset] ?? String(month);
  if (day === undefined) {
    return `${monthName} ${String(year)}`;
  }

  return `${monthName} ${String(day)}, ${String(year)}`;
}

/**
 * Checks whether two date tuples agree on every component they share.
 * @param a - First date tuple.
 * @param b - Second date tuple.
 * @returns True when compatible (e.g. `[2026]` and `[2026, 3, 15]`).
 */
export function datesCompatible(a: DateParts, b: DateParts): boolean {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index += 1) {
    if (a[index] !== b[index]) {
      return false;
    }
  }

  return true;
}

/**
 * Returns the more specific of two compatible optional dates.
 * @param a - First date tuple.
 * @param b - Second date tuple.
 * @returns The tuple with more parts, preferring `a` on ties.
 */
export function moreSpecificDate(a: DateParts | undefined, b: DateParts | undefined): DateParts | undefined {
  if (a === undefined) {
    return b;
  }
  if (b === undefined) {
    return a;
  }

  return b.length > a.length ? b : a;
}

/**
 * Earliest calendar date (`YYYY-MM-DD`) consistent with partial or full `DateParts`.
 * @param parts - Calendar date parts.
 * @returns Lower bound ISO date.
 */
export function earliestIsoDate(parts: DateParts): string {
  const [year, month, day] = parts;

  return `${pad(year, yearDigits)}-${pad(month ?? minMonth, monthDayDigits)}-${pad(day ?? firstDayOfMonth, monthDayDigits)}`;
}

/**
 * Latest calendar date (`YYYY-MM-DD`) consistent with partial or full `DateParts`.
 * @param parts - Calendar date parts.
 * @returns Upper bound ISO date using the actual last day of the month.
 */
export function latestIsoDate(parts: DateParts): string {
  const [year, month, day] = parts;
  if (month === undefined) {
    return `${pad(year, yearDigits)}-12-31`;
  }
  if (day !== undefined) {
    return `${pad(year, yearDigits)}-${pad(month, monthDayDigits)}-${pad(day, monthDayDigits)}`;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();

  return `${pad(year, yearDigits)}-${pad(month, monthDayDigits)}-${pad(lastDay, monthDayDigits)}`;
}

const firstCapture = 1;
const secondCapture = 2;
const thirdCapture = 3;

/**
 * Parses an ISO `YYYY-MM-DD` date into validated calendar date parts.
 * @param iso - ISO date string.
 * @returns The validated `[YYYY, MM, DD]` tuple, or `undefined` when invalid.
 */
export function parseIsoDate(iso: string): DateParts | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso);
  if (match === null) {
    return undefined;
  }
  const parts = [Number(match[firstCapture]), Number(match[secondCapture]), Number(match[thirdCapture])];

  return isValidCalendarDate(parts) ? parts : undefined;
}

/**
 * Parses the date from a Markdown `## Update, ...` heading.
 * @param headingText - Plain text of an H2 heading.
 * @returns Validated date parts, `'invalid'` for an `Update,` heading with a malformed date, or `undefined` for non-Update headings.
 */
export function parseUpdateHeadingDate(headingText: string): DateParts | 'invalid' | undefined {
  const trimmed = headingText.trim();
  if (!/^update,/iu.test(trimmed)) {
    return undefined;
  }
  const full = /^Update,\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s*[:—–-].*)?$/u.exec(trimmed);
  if (full !== null) {
    const day = Number(full[firstCapture]);
    const monthName = (full[secondCapture] ?? '').toLowerCase();
    const year = Number(full[thirdCapture]);
    const monthIndex = fullMonths.indexOf(monthName);
    if (monthIndex === -1) {
      return 'invalid';
    }
    const parts = [year, monthIndex + monthIndexOffset, day];

    return isValidCalendarDate(parts) ? parts : 'invalid';
  }
  const monthYear = /^Update,\s+([A-Za-z]+)\s+(\d{4})(?:\s*[:—–-].*)?$/u.exec(trimmed);
  if (monthYear !== null) {
    const monthName = (monthYear[firstCapture] ?? '').toLowerCase();
    const year = Number(monthYear[secondCapture]);
    const monthIndex = fullMonths.indexOf(monthName);
    if (monthIndex === -1) {
      return 'invalid';
    }
    const parts = [year, monthIndex + monthIndexOffset];

    return isValidCalendarDate(parts) ? parts : 'invalid';
  }

  return 'invalid';
}

/**
 * Rewrites a valid `Update,` heading to a new date, keeping any description after the old one.
 * @param headingText - Plain text of the current heading.
 * @param iso - The new ISO `YYYY-MM-DD` date.
 * @returns The heading line, with its `##` marker.
 */
export function redatedUpdateHeading(headingText: string, iso: string): string {
  const [year = '', month = '', day = ''] = iso.split('-');
  const monthName = fullMonths[Number(month) - monthIndexOffset] ?? '';
  const suffix = /^Update,\s+(?:\d{1,2}\s+)?[A-Za-z]+\s+\d{4}(.*)$/iu.exec(headingText.trim())?.[firstCapture] ?? '';

  return `## Update, ${String(Number(day))} ${monthName.charAt(0).toUpperCase()}${monthName.slice(1)} ${year}${suffix}`;
}

/**
 * Returns the stricter (earlier) of two date cutoffs.
 * @param a - First cutoff date.
 * @param b - Second cutoff date.
 * @returns The earlier cutoff, comparing earliest then latest possible calendar date.
 */
export function earlierDateCutoff(a: DateParts, b: DateParts): DateParts {
  const aEarliest = earliestIsoDate(a);
  const bEarliest = earliestIsoDate(b);
  if (aEarliest !== bEarliest) {
    return aEarliest < bEarliest ? a : b;
  }

  return latestIsoDate(a) <= latestIsoDate(b) ? a : b;
}

/**
 * Compares a source's issued date against a cutoff date (`YYYY-MM-DD` or `DateParts`).
 * @param sourceDate - The source's validated date parts.
 * @param cutoff - The post or Update heading cutoff date.
 * @returns `'ok'` when guaranteed on or before `cutoff`, `'later'` when guaranteed after, or `'ambiguous'` when too coarse.
 */
export function compareSourceDate(sourceDate: DateParts, cutoff: DateParts | string): 'ambiguous' | 'later' | 'ok' {
  const cutoffEarliest = typeof cutoff === 'string' ? cutoff : earliestIsoDate(cutoff);
  const cutoffLatest = typeof cutoff === 'string' ? cutoff : latestIsoDate(cutoff);
  if (earliestIsoDate(sourceDate) > cutoffLatest) {
    return 'later';
  }
  if (latestIsoDate(sourceDate) > cutoffEarliest) {
    return 'ambiguous';
  }

  return 'ok';
}

function surname(author: ReferenceAuthor): string {
  return author.family ?? author.literal ?? '';
}

function formatAuthorName(author: ReferenceAuthor): string {
  if (author.family === undefined) {
    return author.literal ?? '';
  }
  if (author.given === undefined || author.given.trim() === '') {
    return author.family;
  }
  const initials = author.given
    .trim()
    .split(/[\s-]+/u)
    .filter((part) => part !== '')
    .map((part) => `${part[0] ?? ''}.`)
    .join(' ');

  return `${initials} ${author.family}`;
}

function formatAuthors(authors: readonly ReferenceAuthor[] | undefined): string | undefined {
  if (authors === undefined || authors.length === 0) {
    return undefined;
  }
  const formatted = authors.map(formatAuthorName).filter((value) => value !== '');
  const [first, second] = formatted;
  if (first === undefined) {
    return undefined;
  }
  if (formatted.length === 1) {
    return first;
  }
  if (formatted.length === 2 && second !== undefined) {
    return `${first} and ${second}`;
  }

  return `${first} et al.`;
}

/**
 * Fields needed to render an IEEE-style Markdown footnote body from a bibliography record.
 */
export interface FootnoteSource {
  readonly DOI?: string | undefined;
  readonly URL?: string | undefined;
  readonly archive?: string | undefined;
  readonly author?: readonly ReferenceAuthor[] | undefined;
  readonly 'container-title'?: string | undefined;
  readonly issue?: number | string | undefined;
  readonly issued?: DateParts | undefined;
  readonly note?: string | undefined;
  readonly page?: string | undefined;
  readonly publisher?: string | undefined;
  readonly title?: string | undefined;
  readonly type?: string | undefined;
  readonly volume?: number | string | undefined;
}

/**
 * Formats a bibliography entry as an IEEE-style Markdown footnote body that satisfies `checkFootnotes`.
 * @param entry - The bibliography source fields.
 * @returns The rendered footnote text without the leading `[^id]: `.
 */
export function formatFootnoteMarkdown(entry: FootnoteSource): string {
  const parts: string[] = [];
  const who = formatAuthors(entry.author);
  if (who !== undefined) {
    parts.push(`${who},`);
  }
  const rawTitle = entry.title ?? entry.URL ?? 'Untitled';
  const isBook = entry.type === 'book';
  if (isBook) {
    parts.push(`*${rawTitle}*.`);
  } else {
    const endsWithStop = /[?!]$/u.test(rawTitle);
    parts.push(`"${rawTitle}${endsWithStop ? '' : ','}"`);
  }
  const details: string[] = [];
  if (entry['container-title'] !== undefined) {
    details.push(`*${entry['container-title']}*`);
  }
  if (entry.publisher !== undefined && entry.publisher !== entry['container-title']) {
    details.push(entry.publisher);
  }
  if (entry.volume !== undefined) {
    details.push(`vol. ${String(entry.volume)}`);
  }
  if (entry.issue !== undefined) {
    details.push(`no. ${String(entry.issue)}`);
  }
  if (entry.page !== undefined) {
    details.push(`pp. ${entry.page}`);
  }
  if (entry.issued !== undefined) {
    details.push(formatDisplayDate(entry.issued));
  }
  if (entry.DOI !== undefined) {
    details.push(`doi: ${entry.DOI}`);
  }
  if (details.length > 0) {
    parts.push(`${details.join(', ')}.`);
  }
  if (entry.note !== undefined) {
    const trimmed = entry.note.trim();
    parts.push(trimmed.endsWith('.') ? trimmed : `${trimmed}.`);
  }
  if (entry.URL !== undefined) {
    parts.push(`[Online]. Available: <${entry.URL}>.`);
  }
  if (entry.archive !== undefined) {
    parts.push(`Archived: <${entry.archive}>.`);
  }

  return parts.join(' ');
}

/**
 * The author-year text of an in-text citation.
 * @param entry - A reference.
 * @returns For one author `Smith, 2020`, two `Smith and Jones, 2020`, three or more `Smith et al., 2020`, with `n.d.` when undated.
 */
export function inTextLabel(entry: Reference): string {
  const authors = (entry.author ?? []).map(surname).filter((n) => n !== '');
  const year = datePartsOf(entry)?.[0];
  const when = year === undefined ? 'n.d.' : String(year);
  const [first, second] = authors;
  const who = first === undefined ? (entry.title ?? entry.id) : authors.length === 1 ? first : authors.length === 2 && second !== undefined ? `${first} and ${second}` : `${first} et al.`;

  return `${who}, ${when}`;
}

/**
 * Formats every reference as an APA bibliography entry.
 * @param entries - The references.
 * @returns One formatted plain-text entry per reference, in the same order.
 */
export function formatBibliography(entries: readonly Reference[]): readonly string[] {
  const text = new Cite([...entries]).format('bibliography', { format: 'text', lang: 'en-GB', template: 'apa' });

  return text.split('\n').filter((line) => line.trim() !== '');
}

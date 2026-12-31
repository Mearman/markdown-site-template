import { describe, expect, it } from 'vitest';

import {
  compareSourceDate,
  datesCompatible,
  earlierDateCutoff,
  earliestIsoDate,
  formatBibliography,
  formatDateParts,
  formatDisplayDate,
  formatFootnoteMarkdown,
  inTextLabel,
  latestIsoDate,
  moreSpecificDate,
  parseIsoDate,
  parseReferences,
  parseUpdateHeadingDate,
} from '../src/lib/citations';

const knuthYear = 1984;
const lamportYear = 1982;
const year1976 = 1976;
const year2023 = 2023;
const year2026 = 2026;
const month2 = 2;
const month3 = 3;
const month4 = 4;
const month5 = 5;
const month6 = 6;
const month12 = 12;
const day1 = 1;
const day18 = 18;
const day28 = 28;
const day29 = 29;
const day30 = 30;
const day31 = 31;
const leapYear = 2024;

const raw = [
  { author: [{ family: 'Knuth', given: 'Donald E.' }], id: 'knuth1984', issued: { 'date-parts': [[knuthYear]] }, title: 'Literate programming', type: 'article-journal' },
  { author: [{ family: 'Lamport', given: 'Leslie' }, { family: 'Shostak', given: 'Robert' }, { family: 'Pease', given: 'Marshall' }], id: 'lamport1982', issued: { 'date-parts': [[lamportYear]] }, title: 'The Byzantine generals problem', type: 'article-journal' },
];

/* The first format call loads the CSL style and locale. */
const coldStartMilliseconds = 60_000;

describe('citations', () => {
  it('labels one, two, three authors and no date', () => {
    const [knuth, lamport] = parseReferences(raw);
    expect(inTextLabel(knuth as never)).toBe('Knuth, 1984');
    expect(inTextLabel(lamport as never)).toBe('Lamport et al., 1982');
    expect(inTextLabel({ author: [{ family: 'A' }, { family: 'B' }], id: 'x', title: 'T', type: 'book' })).toBe('A and B, n.d.');
  });

  it('rejects duplicate ids, invalid ids, Wayback URLs in URL, and impossible calendar dates', () => {
    expect(() => parseReferences([raw[0], raw[0]])).toThrow(/more than once/);
    expect(() => parseReferences([{ id: '1bad', title: 'T', type: 'book' }])).toThrow();
    expect(() => parseReferences([{ URL: 'https://web.archive.org/web/20260101000000id_/https://example.org', id: 'wb', title: 'T', type: 'webpage' }])).toThrow();
    expect(() => parseReferences([{ id: 'badDate', issued: { 'date-parts': [[year2026, month2, day29]] }, title: 'T', type: 'webpage' }])).toThrow();
    expect(parseReferences([{ id: 'leapDate', issued: { 'date-parts': [[leapYear, month2, day29]] }, title: 'T', type: 'webpage' }])).toHaveLength(1);
    expect(() => parseReferences([{ id: 'badMonth', issued: { 'date-parts': [[year2026, month12 + 1]] }, title: 'T', type: 'webpage' }])).toThrow();
  });

  it('formats, checks compatibility and orders partial and full dates', () => {
    expect(formatDateParts([year2026])).toBe('2026');
    expect(formatDateParts([year2026, month5])).toBe('2026-05');
    expect(formatDateParts([year2026, month12, day18])).toBe('2026-12-18');
    expect(formatDisplayDate([year2026])).toBe('2026');
    expect(formatDisplayDate([year2026, month5])).toBe('May 2026');
    expect(formatDisplayDate([year2026, month12, day18])).toBe('Dec. 18, 2026');
    expect(datesCompatible([year2026], [year2026, month5, day18])).toBe(true);
    expect(datesCompatible([year2026, month2], [year2026, month5])).toBe(false);
    expect(moreSpecificDate([year2026], [year2026, month5])).toEqual([year2026, month5]);
    expect(earliestIsoDate([year2026, month2])).toBe('2026-02-01');
    expect(latestIsoDate([year2026, month2])).toBe(`2026-02-${String(day28)}`);
    expect(latestIsoDate([leapYear, month2])).toBe(`2024-02-${String(day29)}`);
    expect(compareSourceDate([year2026], '2026-06-01')).toBe('ambiguous');
    expect(compareSourceDate([year2026, month5], '2026-06-01')).toBe('ok');
    expect(compareSourceDate([year2026, month12, day18], '2026-06-01')).toBe('later');
  });

  it('formats IEEE-shaped markdown footnotes for articles, books and web sources', () => {
    expect(formatFootnoteMarkdown({
      URL: 'https://example.org/p',
      archive: 'https://web.archive.org/web/20261219000000id_/https://example.org/p',
      author: [{ family: 'McCandlish', given: 'Sam' }],
      issued: [year2026, month12, day18],
      publisher: 'Anthropic',
      title: 'Expanding safeguards',
      type: 'webpage',
    })).toBe('S. McCandlish, "Expanding safeguards," Anthropic, Dec. 18, 2026. [Online]. Available: <https://example.org/p>. Archived: <https://web.archive.org/web/20261219000000id_/https://example.org/p>.');
    expect(formatFootnoteMarkdown({
      author: [{ family: 'Jaynes', given: 'Julian' }],
      issued: [year1976],
      publisher: 'Houghton Mifflin',
      title: 'The Origin of Consciousness',
      type: 'book',
    })).toBe('J. Jaynes, *The Origin of Consciousness*. Houghton Mifflin, 1976.');
  });

  it('formats an APA bibliography', () => {
    const entries = parseReferences(raw);
    expect(formatBibliography(entries)[0]).toContain('Knuth');
  }, coldStartMilliseconds);

  it('parses ISO dates, Update heading dates, and compares against partial DateParts cutoffs', () => {
    expect(parseIsoDate('2026-06-01')).toEqual([year2026, month6, day1]);
    expect(parseIsoDate('2026-02-29')).toBeUndefined();
    expect(parseIsoDate('2026-06')).toBeUndefined();

    expect(parseUpdateHeadingDate('Update, 1 June 2023')).toEqual([year2023, month6, day1]);
    expect(parseUpdateHeadingDate("Update, 1 June 2023: Bing's concept language")).toEqual([year2023, month6, day1]);
    expect(parseUpdateHeadingDate('Update, April 2023')).toEqual([year2023, month4]);
    expect(parseUpdateHeadingDate('What happened later')).toBeUndefined();
    expect(parseUpdateHeadingDate('Update, 2023')).toBe('invalid');
    expect(parseUpdateHeadingDate('Update, 31 April 2023')).toBe('invalid');
    expect(parseUpdateHeadingDate('Update, 14 Foo 2026')).toBe('invalid');

    expect(earlierDateCutoff([year2026, month4], [year2026, month6, day1])).toEqual([year2026, month4]);
    expect(earlierDateCutoff([year2026, month4, day18], [year2026, month4])).toEqual([year2026, month4]);

    expect(compareSourceDate([year2026, month3, day31], [year2026, month4])).toBe('ok');
    expect(compareSourceDate([year2026, month4, day30], [year2026, month4])).toBe('ambiguous');
    expect(compareSourceDate([year2026, month4, day18], [year2026, month4])).toBe('ambiguous');
    expect(compareSourceDate([year2026, month4], [year2026, month4])).toBe('ambiguous');
    expect(compareSourceDate([year2026, month5, day1], [year2026, month4])).toBe('later');
    expect(compareSourceDate([year2026], [year2026, month4])).toBe('ambiguous');
  });
});

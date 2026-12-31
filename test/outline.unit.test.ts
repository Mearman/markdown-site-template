import { describe, expect, it } from 'vitest';

import { headingIds } from '../src/lib/analyse';
import { outlineOf } from '../src/lib/outline';
import { fractionOf, hasReached, jumpTarget, pinOffset, tailSpace } from '../src/lib/trail';

const body = ['# Title', '', '## One', '', '### One A', '', '### One B', '', '#### Deep', '', '## Two', '', '### Two A', '', '## One', '', '##### Too deep', ''].join('\n');

describe('outlineOf', () => {
  it('lists levels two to four in order, skipping the title and deeper levels', () => {
    expect(outlineOf(body).map((entry) => `${String(entry.depth)}:${entry.text}`)).toEqual(['2:One', '3:One A', '3:One B', '4:Deep', '2:Two', '3:Two A', '2:One']);
  });

  it('gives each heading the id the rest of the site gives it, duplicates suffixed', () => {
    const ids = outlineOf(body).map((entry) => entry.id);
    expect(ids).toEqual(['one', 'one-a', 'one-b', 'deep', 'two', 'two-a', 'one-1']);
    const known = headingIds(body);
    for (const id of ids) {
      expect(known.has(id)).toBe(true);
    }
  });

  it('ends with the references heading the renderer adds below footnotes, with the id it gives it', () => {
    const cited = ['# Title', '', '## One', '', 'Claim.[^1]', '', '[^1]: A. Author, "Title," 2024.', ''].join('\n');
    expect(outlineOf(cited).map((entry) => `${String(entry.depth)}:${entry.id}:${entry.text}`)).toEqual(['2:one:One', '2:footnote-label:References']);
    expect(outlineOf(body).some((entry) => entry.id === 'footnote-label')).toBe(false);
  });

  it('is empty for a body with no navigable headings', () => {
    expect(outlineOf('# Only a title\n\nText.\n')).toEqual([]);
  });
});

const quarter = 0.25;
const spanStart = 100;
const spanEnd = 300;
const quarterWay = 150;

describe('fractionOf', () => {
  it('places a position along a span, clamped to its ends', () => {
    expect(fractionOf(quarterWay, spanStart, spanEnd)).toBe(quarter);
    expect(fractionOf(spanStart - 1, spanStart, spanEnd)).toBe(0);
    expect(fractionOf(spanEnd + 1, spanStart, spanEnd)).toBe(1);
  });

  it('is zero for a span with no length', () => {
    expect(fractionOf(spanStart, spanStart, spanStart)).toBe(0);
    expect(fractionOf(spanStart, spanStart, spanStart - 1)).toBe(0);
  });
});

const readingLine = 437;
const aFraction = 0.3;

describe('hasReached', () => {
  it('counts a heading on the reading line, even a fraction of a pixel below it', () => {
    expect(hasReached(readingLine, readingLine)).toBe(true);
    expect(hasReached(readingLine + aFraction, readingLine)).toBe(true);
  });

  it('does not count a heading clearly below the line, wherever the window ends', () => {
    expect(hasReached(readingLine + readingLine, readingLine)).toBe(false);
  });

  it('counts a heading above the line', () => {
    expect(hasReached(-readingLine, readingLine)).toBe(true);
  });
});

describe('tailSpace', () => {
  const windowHeight = 844;
  const documentHeight = 5000;
  const nearTheEnd = 200;

  it('is the room a heading in the last screenful lacks to reach the reading line', () => {
    const lastTop = documentHeight - nearTheEnd;
    const room = tailSpace(windowHeight, readingLine, documentHeight, lastTop);
    /* With that room the page scrolls far enough for the heading's top to sit on the line. */
    expect(documentHeight + room - windowHeight).toBe(lastTop - readingLine);
  });

  it('is nothing when the last heading can already reach the line', () => {
    expect(tailSpace(windowHeight, readingLine, documentHeight, documentHeight - windowHeight)).toBe(0);
  });
});



describe('pinOffset', () => {
  const whole = 155;
  const fractional = 154.53;

  it('rounds a fractional title height down so the pinned heading overlaps it rather than leaving a gap', () => {
    expect(pinOffset(fractional)).toBeLessThanOrEqual(fractional);
    expect(fractional - pinOffset(fractional)).toBeLessThan(1);
  });

  it('keeps a whole height as it is', () => {
    expect(pinOffset(whole)).toBe(whole);
  });
});

describe('jumpTarget', () => {
  const pinnedAt = 120;
  const farDown = 3000;
  const nearTop = 50;

  it('scrolls so a heading lands where it pins, whichever way it is from the reader', () => {
    expect(jumpTarget(farDown, pinnedAt)).toBe(farDown - pinnedAt);
  });

  it('aims at the heading in the flow, not where it is pinned now, so a passed heading is a full jump back', () => {
    const pinnedNow = farDown + pinnedAt;
    expect(jumpTarget(nearTop + pinnedAt, pinnedAt)).toBe(nearTop);
    expect(jumpTarget(nearTop + pinnedAt, pinnedAt)).not.toBe(jumpTarget(pinnedNow, pinnedAt));
  });

  it('never scrolls above the top of the document', () => {
    expect(jumpTarget(nearTop, pinnedAt)).toBe(0);
  });
});

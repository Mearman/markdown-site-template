import { describe, expect, it } from 'vitest';

import { buildArchive, publishedPosts } from '../src/lib/archive';
import { buildModel } from '../src/lib/model';
import type { Publication } from '../src/lib/schema';
import { buildTimeline, maxSpacingStep, spacingStep } from '../src/lib/timeline';
import { postEvents } from '../src/lib/events';

const doubling = 2;
const fractionalDays = 1.5;
/* Days from 2 to 20 January 2025, and from 30 December 2024 to 2 January 2025. */
const januaryGap = 18;
const turnOfYearGap = 3;

function model(files: Readonly<Record<string, string>>) {
  return buildModel({ files: new Map(Object.entries(files)), repos: [] });
}

function post(published: Publication): string {
  return `---\ntitle: T\npublished: ${String(published)}\n---\nBody\n`;
}

function posts(...names: readonly string[]) {
  return publishedPosts(model(Object.fromEntries(names.map((name) => [`posts/${name}.md`, post(true)]))).docs);
}

describe('publishedPosts', () => {
  const docs = model({
    'pages/about.md': post(true),
    'posts/2025-01-01-draft.md': post(false),
    'posts/2025-01-02-live.md': post(true),
    'posts/2025-01-03-unlisted.md': post('unlisted'),
  }).docs;

  it('keeps published listed posts and drops drafts, unlisted posts and pages', () => {
    expect(publishedPosts(docs).map((doc) => doc.slug)).toEqual(['live']);
  });

  it('is the selection both the archive and the timeline lay out', () => {
    const selected = publishedPosts(docs);
    expect([...buildArchive(selected).values()].flatMap((period) => period.posts.map((doc) => doc.slug))).not.toContain('draft');
    expect([...buildArchive(selected).values()].flatMap((period) => period.posts.map((doc) => doc.slug))).not.toContain('unlisted');
    expect(buildTimeline(postEvents(selected)).flatMap((year) => year.months.flatMap((month) => month.entries.map((entry) => entry.event.post)))).toEqual(['live']);
  });
});

describe('spacingStep', () => {
  it('gives posts on the same day no room between them', () => {
    expect(spacingStep(0)).toBe(0);
  });

  it('adds one step each time the gap doubles, and none until it does', () => {
    for (let step = 1; step < maxSpacingStep; step += 1) {
      const shortest = doubling ** (step - 1);
      expect(spacingStep(shortest), `${String(shortest)} days`).toBe(step);
      expect(spacingStep(shortest * doubling - 1), `${String(shortest * doubling - 1)} days`).toBe(step);
    }
  });

  it('never grows past the cap, however long the gap', () => {
    const decade = 3653;
    expect(spacingStep(decade)).toBe(maxSpacingStep);
    expect(spacingStep(Number.MAX_SAFE_INTEGER)).toBe(maxSpacingStep);
  });

  it('rejects a negative or fractional gap', () => {
    expect(() => spacingStep(-1)).toThrow(/whole number of days/);
    expect(() => spacingStep(fractionalDays)).toThrow(/whole number of days/);
  });
});

describe('buildTimeline', () => {
  it('is empty when there are no posts', () => {
    expect(buildTimeline(postEvents([]))).toEqual([]);
  });

  it('places a single post with no room above it and no quiet years', () => {
    const [year, ...rest] = buildTimeline(postEvents(posts('2024-06-01-only')));
    expect(rest).toEqual([]);
    expect(year?.key).toBe('2024');
    expect(year?.quietAfter).toBeUndefined();
    expect(year?.months.map((month) => [month.key, month.label])).toEqual([['2024-06', 'June 2024']]);
    expect(year?.months[0]?.entries.map((entry) => [entry.event.date, entry.daysSinceNewer, entry.step])).toEqual([['2024-06-01', undefined, 0]]);
  });

  it('groups by year and month, newest first throughout, whatever order the posts come in', () => {
    const timeline = buildTimeline(postEvents(posts('2025-01-20-c', '2024-12-30-a', '2025-03-05-d', '2025-01-02-b')));
    expect(timeline.map((year) => [year.key, year.months.map((month) => month.key)])).toEqual([
      ['2025', ['2025-03', '2025-01']],
      ['2024', ['2024-12']],
    ]);
    expect(timeline.flatMap((year) => year.months.flatMap((month) => month.entries.map((entry) => entry.event.date)))).toEqual(['2025-03-05', '2025-01-20', '2025-01-02', '2024-12-30']);
  });

  it('measures each gap from the newer post above, across month and year boundaries', () => {
    const entries = buildTimeline(postEvents(posts('2025-01-02-b', '2024-12-30-a', '2025-01-20-c'))).flatMap((year) => year.months.flatMap((month) => month.entries));
    expect(entries.map((entry) => [entry.event.date, entry.daysSinceNewer, entry.step])).toEqual([
      ['2025-01-20', undefined, 0],
      ['2025-01-02', januaryGap, spacingStep(januaryGap)],
      ['2024-12-30', turnOfYearGap, spacingStep(turnOfYearGap)],
    ]);
    expect(buildTimeline(postEvents(posts('2025-01-02-b', '2024-12-30-a', '2025-01-20-c'))).flatMap((year) => year.months.map((month) => [month.key, month.step]))).toEqual([
      ['2025-01', 0],
      ['2024-12', spacingStep(turnOfYearGap)],
    ]);
  });

  it('keeps posts on the same day together with no room between them, ordered by slug', () => {
    const entries = buildTimeline(postEvents(posts('2025-03-05-e', '2025-03-05-d'))).flatMap((year) => year.months.flatMap((month) => month.entries));
    expect(entries.map((entry) => [entry.event.post, entry.step])).toEqual([
      ['d', 0],
      ['e', 0],
    ]);
  });

  it('names the years without posts between two years that have them, and caps the spacing across the gap', () => {
    const timeline = buildTimeline(postEvents(posts('2025-05-18-later', '2021-12-23-earlier', '2020-01-01-earliest')));
    expect(timeline.map((year) => [year.key, year.quietAfter])).toEqual([
      ['2025', undefined],
      ['2021', { from: '2022', to: '2024' }],
      ['2020', undefined],
    ]);
    expect(timeline[1]?.months[0]?.entries[0]?.step).toBe(maxSpacingStep);
  });

  it('names a single quiet year once', () => {
    expect(buildTimeline(postEvents(posts('2023-01-01-b', '2021-01-01-a')))[1]?.quietAfter).toEqual({ from: '2022', to: '2022' });
  });
});

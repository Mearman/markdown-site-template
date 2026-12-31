import { MantineProvider } from '@mantine/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Timeline } from '../src/components/Timeline';
import { publishedPosts } from '../src/lib/archive';
import { postEvents, updateEvents } from '../src/lib/events';
import { buildModel } from '../src/lib/model';
import { buildTimeline, maxSpacingStep } from '../src/lib/timeline';

const files = new Map([
  ['posts/2025-03-05-newest.md', '---\ntitle: Newest\ndescription: The newest one.\ntags: [rust, ai/ml]\npublished: true\n---\n'],
  ['posts/2025-03-05-twin.md', '---\ntitle: Twin\npublished: true\n---\n'],
  ['posts/2024-01-10-draft.md', '---\ntitle: Secret draft\npublished: false\n---\n'],
  ['posts/2021-06-01-old.md', '---\ntitle: Old\npublished: true\n---\n'],
]);
const years = buildTimeline(postEvents(publishedPosts(buildModel({ files, repos: [] }).docs)));
const html = renderToStaticMarkup(createElement(MantineProvider, null, createElement(Timeline, { heading: createElement('h1', null, 'Timeline'), of: 'posts', recent: 2, tagLabel: (tag: string) => `#${tag}`, years })));

describe('Timeline markup', () => {
  it('nests ordered lists of years, months and articles, newest first, with only published posts', () => {
    expect(html).toMatch(/<div class="[^"]*" data-pagefind-body="" data-pagefind-meta="kind:posts"><h1>Timeline<\/h1><ol aria-label="Posts by year"/);
    expect([...html.matchAll(/<article><h4[^>]*><a [^>]*href="([^"]+)"/g)].map((match) => match[1])).toEqual(['/posts/newest/', '/posts/twin/', '/posts/old/']);
    expect(html).not.toContain('Secret draft');
    expect(html).not.toContain('/posts/draft/');
  });

  it('marks every year, month and post date with a time element and a machine-readable datetime', () => {
    expect([...html.matchAll(/<time[^>]*dateTime="([^"]+)"/gi)].map((match) => match[1])).toEqual(['2025', '2025-03', '2025-03-05', '2025-03-05', '2021', '2021-06', '2021-06-01']);
  });

  it('writes each post\'s spacing step as a class the server chose, with none for a post on the same day as the one above', () => {
    expect([...html.matchAll(/data-step="(\d+)"/g)].map((match) => Number(match[1]))).toEqual([0, 0, maxSpacingStep]);
  });

  it('names the quiet years between 2021 and 2025, and shows the description and tags as secondary text', () => {
    expect(html).toContain('No posts from 2022 to 2024');
    expect(html).toContain('The newest one.');
    expect(html).toContain('#rust · #ai/ml');
  });

  it('leaves updates out of the short list without their taking a place in it', () => {
    const posts = publishedPosts(buildModel({ files: new Map([...files, ['posts/2020-01-01-revised.md', '---\ntitle: Revised\npublished: true\n---\n\n## Update, 4 April 2025\n']]), repos: [] }).docs);
    const updated = buildTimeline([...postEvents(posts), ...updateEvents(posts)]);
    const markup = renderToStaticMarkup(createElement(MantineProvider, null, createElement(Timeline, { heading: null, of: 'events', recent: 2, tagLabel: String, years: updated })));
    const shown = [...markup.matchAll(/<li [^>]*data-step="\d+"[^>]*>[\s\S]*?<a [^>]*href="([^"]+)"/g)].filter((match) => !match[0].slice(0, match[0].indexOf('>')).includes('data-later'));

    expect(shown.map((match) => match[1])).toEqual(['/posts/newest/', '/posts/twin/']);
  });

  it('says there are no posts when the timeline is empty', () => {
    const empty = renderToStaticMarkup(createElement(MantineProvider, null, createElement(Timeline, { heading: null, of: 'posts', recent: 2, tagLabel: String, years: [] })));
    expect(empty).toContain('No posts yet.');
    expect(empty).not.toContain('<ol');
  });
});

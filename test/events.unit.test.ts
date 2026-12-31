import { describe, expect, it } from 'vitest';

import { publishedPosts } from '../src/lib/archive';
import { buildBibliography } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { updateEvents, workEvents } from '../src/lib/events';
import { buildModel } from '../src/lib/model';
import { siteConfig } from '../src/site.config';

const files = new Map([
  ['posts/2025-03-05-first.md', '---\ntitle: First\npublished: true\n---\n\n## Background\n\n## Update, 2 April 2025: a second go\n\n## Update, May 2025\n'],
  ['posts/2025-03-06-draft.md', '---\ntitle: Draft\npublished: false\n---\n\n## Update, 2 April 2025\n'],
]);

const year = 2025;
const month = 4;

describe('timeline events', () => {
  it('makes one event of each dated Update section of a published post, linking to the section', () => {
    const events = updateEvents(publishedPosts(buildModel({ files, repos: [] }).docs));

    expect(events.map((event) => [event.date, event.href, event.description])).toEqual([
      ['2025-04-02', '/posts/first/#at:update-2-april-2025-a-second-go', 'a second go'],
      ['2025-05', '/posts/first/#at:update-may-2025', undefined],
    ]);
  });

  it('takes the author\'s repositories, releases and gists from the URLs given, once each, and nobody else\'s', () => {
    const own = [`https://github.com/${siteConfig.github}/thing`, `https://github.com/${siteConfig.owners.at(-1) ?? siteConfig.github}/tool/releases/tag/v1.0.0`, `https://gist.github.com/${siteConfig.github}/0a1b2c3d`];
    const others = ['https://github.com/someone/thing', `https://github.com/${siteConfig.github}/thing/pull/1`, 'https://example.com/a'];
    const refs = parseReferences([...own, ...others].map((URL, index) => ({ URL, id: `r${String(index)}`, issued: { 'date-parts': [[year, month, index + 1]] }, title: `Record ${String(index)}`, type: 'webpage' })));
    const bibliography = buildBibliography(refs, buildModel({ files: new Map(), repos: [] }));
    const events = workEvents([...own, ...others, ...own], bibliography);

    expect(events.map((event) => [event.kind, event.date, event.href])).toEqual([
      ['Repository', '2025-04-01', own[0]],
      ['Release', '2025-04-02', own[1]],
      ['Gist', '2025-04-03', own[2]],
    ]);
  });
});

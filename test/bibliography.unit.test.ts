import { describe, expect, it } from 'vitest';

import { analyse } from '../src/lib/analyse';
import { bibliographyUrlKey, buildBibliography, expandBibliographyMarkdown, parseFootnoteDefinition, titlesCompatible } from '../src/lib/bibliography';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import { renderBody } from '../src/lib/render';

const year1959 = 1959;
const year1985 = 1985;
const year2024 = 2024;
const year2025 = 2025;
const year2026 = 2026;
const month3 = 3;
const month5 = 5;
const month6 = 6;
const day2 = 2;
const day14 = 14;
const day15 = 15;
const expectedConflicts = 4;

const modelOf = (files: Readonly<Record<string, string>>) => buildModel({ files: new Map(Object.entries(files)), repos: [] });

describe('bibliographyUrlKey', () => {
  it('unwraps Wayback URLs, upgrades http to https, strips fragments/trailing slashes and lowercases GitHub owner/repo', () => {
    expect(bibliographyUrlKey('https://web.archive.org/web/20261201005418id_/http://luajit.org/luajit.html')).toBe('https://luajit.org/luajit.html');
    expect(bibliographyUrlKey('https://github.com/ChrisLGarry/Apollo-11/')).toBe('https://github.com/chrislgarry/apollo-11');
    expect(bibliographyUrlKey('https://github.com/Microsoft/Calculator/issues/178#top')).toBe('https://github.com/microsoft/calculator/issues/178');
    expect(bibliographyUrlKey('https://github.com/cia-foundation/TempleOS/blob/archive/Doc/Charter.DD')).toBe('https://github.com/cia-foundation/templeos/blob/archive/Doc/Charter.DD');
    expect(bibliographyUrlKey('https://raw.githubusercontent.com/Owner/Repo/abc123/README.md')).toBe('https://github.com/owner/repo/blob/abc123/README.md');
  });

  it('accepts a Wayback snapshot of raw.githubusercontent.com for a matching GitHub blob reference without conflict', () => {
    const refs = parseReferences([
      {
        URL: 'https://github.com/pyca/verified-garbage/blob/899205c5246c5d2c783025ac834c1414dd04f0c7/README.md',
        archive: 'https://web.archive.org/web/20261222005156id_/https://raw.githubusercontent.com/pyca/verified-garbage/899205c5246c5d2c783025ac834c1414dd04f0c7/README.md',
        id: 'readme',
        issued: { 'date-parts': [[year2026]] },
        title: 'Verified Garbage',
        type: 'webpage',
      },
    ]);
    const built = buildBibliography(refs, modelOf({}));
    expect(built.problems).toEqual([]);
  });
});

describe('parseFootnoteDefinition', () => {
  it('ignores accessed dates, quoted title dates, DOI and arXiv IDs when extracting issued dates', async () => {
    const { parseMarkdown } = await import('../src/lib/analyse');
    const body = [
      '[^nvidia]: NVIDIA Corporation, "Form 10-Q for the quarterly period ended October 25, 2026," accessed Dec. 19, 2026. [Online]. Available: <https://www.sec.gov/nvda.htm>. Archived: <https://web.archive.org/web/20261218124015id_/https://www.sec.gov/nvda.htm>',
      '[^cnp]: Haoran Xu and Fredrik Kjolstad, ["Copy-and-Patch Compilation"](https://arxiv.org/abs/2011.13127), arXiv 2011.13127.',
      '[^npl]: National Physical Laboratory, *Symposium Held on 24th November 1958*, vol. 1. London: HMSO, 1959.',
    ].join('\n');
    const defs: ReturnType<typeof parseFootnoteDefinition>[] = [];
    const { visit } = await import('unist-util-visit');
    visit(parseMarkdown(body), 'footnoteDefinition', (node) => {
      defs.push(parseFootnoteDefinition(node));
    });
    expect(defs[0]?.issued).toBeUndefined();
    expect(defs[0]?.primaryUrl).toBe('https://www.sec.gov/nvda.htm');
    expect(defs[0]?.archive).toBe('https://web.archive.org/web/20261218124015id_/https://www.sec.gov/nvda.htm');
    expect(defs[1]?.issued).toBeUndefined();
    expect(defs[2]?.issued).toEqual([year1959]);
  });
});

describe('titlesCompatible', () => {
  it('normalises curly quotes, dashes, case and trailing punctuation', () => {
    expect(titlesCompatible('“Claude\u2019s Guide – Part 1.”', '"Claude\'s Guide - Part 1"')).toBe(true);
    expect(titlesCompatible('First title', 'Second title')).toBe(false);
  });
});

describe('dual declaration, deduplication and cross-population', () => {
  it('expands a bare [^id] declared only in data/references.json into an IEEE footnote and graph edge', async () => {
    const refs = parseReferences([
      {
        URL: 'https://example.org/paper.pdf',
        archive: 'https://web.archive.org/web/20260101000000id_/https://example.org/paper.pdf',
        author: [{ family: 'Naur', given: 'Peter' }],
        id: 'naur',
        issued: { 'date-parts': [[year1985]] },
        title: 'Programming as theory building',
        type: 'article-journal',
      },
    ]);
    const files = {
      'posts/2024-05-01-a.md': '---\ntitle: A\npublished: true\n---\nTheory matters.[^naur]\n',
    };
    const model = modelOf(files);
    const analysis = analyse(model, new Set(Object.keys(files)), { references: refs });
    expect(analysis.problems).toEqual([]);
    expect(analysis.edges).toContainEqual({ from: 'post:a', kind: 'external', to: 'external:https://example.org/paper.pdf' });
    const html = await renderBody({ bibliography: analysis.bibliography, body: model.docs[0]?.body ?? '', model, path: 'posts/2024-05-01-a.md', published: true });
    expect(html).toContain('data-footnotes');
    expect(html).toContain('Programming as theory building');
    expect(html).toContain('https://web.archive.org/web/20260101000000id_/https://example.org/paper.pdf');
  });

  it('deduplicates across footnotes and references.json by normalised URL and cross-populates date and archive in both directions', () => {
    const refs = parseReferences([
      {
        URL: 'https://example.org/guide',
        archive: 'https://web.archive.org/web/20260102000000id_/https://example.org/guide',
        id: 'guide',
        issued: { 'date-parts': [[year2026, month3, day15]] },
        title: 'The Guide',
        type: 'webpage',
      },
      {
        URL: 'https://example.org/other',
        id: 'other',
        title: 'Other Paper',
        type: 'webpage',
      },
    ]);
    const files = {
      'posts/2026-06-01-first.md': [
        '---',
        'title: First',
        'published: true',
        '---',
        'See.[^g][^o]',
        '',
        '[^g]: "The Guide," 2026. [Online]. Available: <http://example.org/guide/>.',
        '[^o]: "Other Paper," May 2025. [Online]. Available: <https://example.org/other>. Archived: <https://web.archive.org/web/20260103000000id_/https://example.org/other>',
      ].join('\n'),
    };
    const model = modelOf(files);
    const analysis = analyse(model, new Set(Object.keys(files)), { references: refs });
    expect(analysis.problems).toEqual([]);
    const guide = analysis.bibliography.publicById.get('g');
    const other = analysis.bibliography.publicById.get('other');
    expect(guide?.id).toBe('guide');
    expect(guide?.issued).toEqual([year2026, month3, day15]);
    expect(guide?.archive).toBe('https://web.archive.org/web/20260102000000id_/https://example.org/guide');
    expect(other?.issued).toEqual([year2025, month5]);
    const expanded = expandBibliographyMarkdown(model.docs[0]?.body ?? '', analysis.bibliography, true);
    expect(expanded).toContain('Archived: <https://web.archive.org/web/20260102000000id_/https://example.org/guide>');
  });

  it('prevents a published document from inheriting citation data declared only in an unpublished draft', () => {
    const files = {
      'posts/2024-01-01-draft.md': [
        '---',
        'title: Draft',
        'published: false',
        '---',
        'See.[^secret]',
        '',
        '[^secret]: "Secret Source," 2023. [Online]. Available: <https://example.org/secret>. Archived: <https://web.archive.org/web/20240101000000id_/https://example.org/secret>',
      ].join('\n'),
      'posts/2024-05-01-live.md': '---\ntitle: Live\npublished: true\n---\nSee.[^secret]\n',
    };
    const model = modelOf(files);
    const analysis = analyse(model, new Set(Object.keys(files)));
    expect(analysis.problems.map((p) => p.kind)).toContain('unpublished-citation-source');
  });
});

describe('conflict detection', () => {
  it('rejects duplicate ids, duplicate normalised URLs, mismatched archive targets and bad Wayback format in references.json', () => {
    const refs = parseReferences([
      { URL: 'https://example.org/a', id: 'a1', issued: { 'date-parts': [[year2024]] }, title: 'A', type: 'webpage' },
      { URL: 'http://example.org/a/', id: 'a2', issued: { 'date-parts': [[year2024]] }, title: 'A', type: 'webpage' },
      { URL: 'https://example.org/b', archive: 'https://web.archive.org/web/20240101000000id_/https://example.org/wrong', id: 'b1', issued: { 'date-parts': [[year2024]] }, title: 'B', type: 'webpage' },
      { URL: 'https://example.org/c', archive: 'http://web.archive.org/web/2024/https://example.org/c', id: 'c1', issued: { 'date-parts': [[year2024]] }, title: 'C', type: 'webpage' },
    ]);
    const bib = buildBibliography(refs, modelOf({}));
    expect(bib.problems.map((p) => p.kind)).toEqual(['bibliography-duplicate-url', 'bibliography-conflict', 'wayback-format']);
  });

  it('rejects conflicting URL, date, title and archive between footnotes and references.json', () => {
    const refs = parseReferences([
      {
        URL: 'https://example.org/source',
        archive: 'https://web.archive.org/web/20260101000000id_/https://example.org/source',
        id: 'src',
        issued: { 'date-parts': [[year2026, month3, day14]] },
        title: 'Canonical Title',
        type: 'webpage',
      },
    ]);
    const files = {
      'posts/2026-06-01-bad-url.md': '---\ntitle: U\n---\nCite.[^src]\n\n[^src]: "Canonical Title," Mar. 14, 2026. [Online]. Available: <https://example.org/different>.',
      'posts/2026-06-01-bad-date.md': '---\ntitle: D\n---\nCite.[^src]\n\n[^src]: "Canonical Title," Mar. 15, 2026. [Online]. Available: <https://example.org/source>.',
      'posts/2026-06-01-bad-title.md': '---\ntitle: T\n---\nCite.[^src]\n\n[^src]: "Another Title," Mar. 14, 2026. [Online]. Available: <https://example.org/source>.',
      'posts/2026-06-01-bad-archive.md': '---\ntitle: A\n---\nCite.[^src]\n\n[^src]: "Canonical Title," Mar. 14, 2026. [Online]. Available: <https://example.org/source>. Archived: <https://web.archive.org/web/20260202000000id_/https://example.org/source>',
    };
    const bib = buildBibliography(refs, modelOf(files));
    expect(bib.problems).toHaveLength(expectedConflicts);
    expect(bib.problems.every((p) => p.kind === 'bibliography-conflict')).toBe(true);
  });
});

describe('external-link chronological check', () => {
  const refs = parseReferences([
    { URL: 'https://example.org/old', id: 'old', issued: { 'date-parts': [[year1985]] }, title: 'Old', type: 'article' },
    { URL: 'https://example.org/may', id: 'may', issued: { 'date-parts': [[year2026, month5]] }, title: 'May', type: 'webpage' },
    { URL: 'https://example.org/same', id: 'same', issued: { 'date-parts': [[year2026, month6, day2]] }, title: 'Same', type: 'webpage' },
    { URL: 'https://example.org/future', id: 'future', issued: { 'date-parts': [[year2026, month6, day14]] }, title: 'Future', type: 'webpage' },
    { URL: 'https://example.org/coarse', id: 'coarse', issued: { 'date-parts': [[year2026]] }, title: 'Coarse', type: 'webpage' },
    { URL: 'https://github.com/example/future-repo', id: 'future-repo', issued: { 'date-parts': [[year2026, month6, day14]] }, title: 'example/future-repo', type: 'software' },
    { URL: 'https://example.org/nodate', id: 'nodate', title: 'No date', type: 'webpage' },
  ]);

  it('allows earlier, same-day, earlier-month, Wayback snapshots of older sources and undated pages', () => {
    const files = {
      'posts/2026-06-02-ok.md': '---\ntitle: OK\npublished: true\n---\n[Old](https://web.archive.org/web/20261201000000id_/https://example.org/old) [May](https://example.org/may) [Same](https://example.org/same) [Ref][old]\n',
      'pages/evergreen.md': '---\ntitle: Evergreen\npublished: true\nrepos: [example/future-repo]\n---\n[Future](https://example.org/future) [^future]\n',
    };
    const model = modelOf(files);
    const analysis = analyse(model, new Set(Object.keys(files)), { references: refs });
    expect(analysis.problems).toEqual([]);
  });

  it('fails future inline links, footnotes, reference links, front-matter repos, ambiguous coarse dates, missing entries and undated sources', () => {
    const files = {
      'posts/2026-06-02-bad.md': [
        '---',
        'title: Bad',
        'published: true',
        'repos: [example/future-repo]',
        '---',
        '[Future](https://example.org/future) [^future] [F][future] [Coarse](https://example.org/coarse) [Missing](https://example.org/missing) [NoDate](https://example.org/nodate)',
      ].join('\n'),
    };
    const model = modelOf(files);
    const analysis = analyse(model, new Set(Object.keys(files)), { references: refs });
    expect(analysis.problems.map((p) => p.kind).sort()).toEqual([
      'ambiguous-source-date',
      'link-to-later-source',
      'link-to-later-source',
      'link-to-later-source',
      'link-to-later-source',
      'missing-bibliography-entry',
      'missing-source-date',
    ]);
  });

  it('uses Update heading dates for Update-section external links and keeps EOF definitions bound to the earliest citing section', () => {
    const files = {
      'posts/2026-06-02-update-ok.md': [
        '---',
        'title: Update OK',
        'published: true',
        '---',
        'Main body.[^old]',
        '',
        '## Update, 15 June 2026',
        '',
        '[Future](https://example.org/future) [^future] [F][future] [^laterfn] [Local][laterdef]',
        '',
        '[^laterfn]: Later, "Future," 14 Jun. 2026. [Online]. Available: <https://example.org/future>.',
        '[laterdef]: https://example.org/future',
      ].join('\n'),
    };
    expect(analyse(modelOf(files), new Set(Object.keys(files)), { references: refs }).problems).toEqual([]);

    const leakFiles = {
      'posts/2026-06-02-leak.md': [
        '---',
        'title: Leak',
        'published: true',
        'repos: [example/future-repo]',
        '---',
        'Body cites [^laterfn] and [Local][laterdef].',
        '',
        '## Update, 15 June 2026',
        '',
        'Update also cites [^laterfn].',
        '',
        '[^laterfn]: Later, "Future," 14 Jun. 2026. [Online]. Available: <https://example.org/future>.',
        '[laterdef]: https://example.org/future',
      ].join('\n'),
    };
    const leakKinds = analyse(modelOf(leakFiles), new Set(Object.keys(leakFiles)), { references: refs }).problems.map((p) => p.kind).sort();
    expect(leakKinds).toEqual([
      'link-to-later-source',
      'link-to-later-source',
      'link-to-later-source',
      'link-to-later-source',
    ]);
  });
});

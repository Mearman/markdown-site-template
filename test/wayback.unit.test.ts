import { afterEach, describe, expect, it, vi } from 'vitest';

import { analyse, parseMarkdown } from '../src/lib/analyse';
import { parseReferences } from '../src/lib/citations';
import { buildModel } from '../src/lib/model';
import { captures, fixCaptures, verifyCapture } from '../src/lib/wayback';

const target = 'http://example.org/a?b=c&d=e#section';
const refYear = 2025;
const fixtureRefs = parseReferences([{ URL: target, id: 'example', issued: { 'date-parts': [[refYear]] }, title: 'Example', type: 'webpage' }]);
const old = `http://web.archive.org/web/20261219103857/${target}`;
const fixed = `https://web.archive.org/web/20261219103857id_/${target}`;
const fix = (body: string): string => fixCaptures(body, captures(parseMarkdown(body)));

describe('Wayback links', () => {
  it('only edits Markdown destinations and preserves the archived address', () => {
    const example = `\`${old}\`\n\n~~~\n${old}\n~~~\n`;
    const links = (url: string): string => `[${old}](${url}) <${url}> ${url}\n\n![alt](${url})\n\n[ref]: ${url}\n\nNote.[^n]\n\n[^n]: <${url}>\n`;
    expect(fix(example + links(old))).toBe(example + links(fixed));
    expect(fix(links(fixed))).toBe(links(fixed));
    expect(fix(fixed.replace('id_', 'if_'))).toBe(fixed);
  });

  it('does not guess missing timestamp digits', () => {
    expect(() => fix(old.replace('20261219103857', '2026'))).toThrow(/14-digit/u);
  });

  it.each(['posts/2026-12-19-example.md', 'pages/nested/example.md'])('enforces the format in %s including drafts', (path) => {
    const problems = (url: string) => {
      const files = new Map([[path, `---\ntitle: Test\npublished: false\n---\n<${url}>\n`]]);

      return analyse(buildModel({ files, repos: [] }), new Set(files.keys()), { references: fixtureRefs }).problems;
    };
    expect(problems(old)).toMatchObject([{ file: path, kind: 'wayback-format' }]);
    expect(problems(fixed)).toEqual([]);
    expect(problems(fixed.replace('id_', ''))).toHaveLength(1);
    expect(problems(fixed.replace('https:', 'http:'))).toHaveLength(1);
  });
});

describe('capture verification', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires a successful replay at the exact timestamp', async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response('ok', { headers: { 'Memento-Datetime': 'Sat, 19 Dec 2026 10:38:57 GMT' } }))
      .mockResolvedValueOnce(new Response('wrong', { headers: { 'Memento-Datetime': 'Sat, 19 Dec 2026 10:38:58 GMT' } }))
      .mockResolvedValueOnce(new Response(null, { status: 302 }))
      .mockResolvedValueOnce(new Response(null))
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', request);
    expect(await verifyCapture(fixed)).toBeUndefined();
    expect(await verifyCapture(fixed)).toMatch(/mismatch/u);
    expect(await verifyCapture(fixed)).toBe('HTTP 302');
    expect(await verifyCapture(fixed)).toBe('Empty capture');
    /* Every attempt fails, so the pauses between them run on fake timers. */
    vi.useFakeTimers();
    const offline = verifyCapture(fixed);
    await vi.runAllTimersAsync();
    expect(await offline).toContain('offline');
    vi.useRealTimers();
  });
});

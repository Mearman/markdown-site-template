import { describe, expect, it } from 'vitest';

import { castFigureHtml, castPlainText, parseCast } from '../src/lib/widgets/cast';

const v3Number = 3;
const firstTime = 0.5;
const secondTime = 2;
const v2 = ['{"version": 2, "width": 80, "height": 24}', '[0.5, "o", "$ ls\\r\\n"]', '[1.25, "i", "x"]', '[2, "o", "\\u001b[1;32mfile\\u001b[0m\\r\\n"]'].join('\n');
const v3 = ['{"version": 3, "term": {"cols": 80, "rows": 24}, "title": "Demo"}', '[0.5, "o", "$ ls\\r\\n"]', '[1.5, "o", "file\\r\\n"]'].join('\n');

describe('parseCast', () => {
  it('reads a v2 recording, keeping output events at their absolute times', () => {
    const cast = parseCast(v2);
    expect(cast.version).toBe(2);
    expect(cast.events).toEqual([{ data: '$ ls\r\n', time: firstTime }, { data: '\u001b[1;32mfile\u001b[0m\r\n', time: secondTime }]);
  });

  it('reads a v3 recording, turning each interval into an absolute time', () => {
    const cast = parseCast(v3);
    expect(cast.version).toBe(v3Number);
    expect(cast.title).toBe('Demo');
    expect(cast.events.map((event) => event.time)).toEqual([firstTime, secondTime]);
  });

  it('fails loudly on empty, malformed and unsupported input', () => {
    expect(() => parseCast('')).toThrow(/empty/);
    expect(() => parseCast('not json')).toThrow(/header/);
    expect(() => parseCast('{"version": 1, "width": 80, "height": 24}')).toThrow(/version/);
    expect(() => parseCast('{"version": 2}')).toThrow(/header/);
    expect(() => parseCast('{"version": 2, "width": 80, "height": 24}\n[1, "o"]')).toThrow(/line 2/);
    expect(() => parseCast('{"version": 2, "width": 80, "height": 24}\n[-1, "o", "x"]')).toThrow(/line 2/);
    expect(() => parseCast('{"version": 2, "width": 80, "height": 24}\n[2, "o", "x"]\n[1, "o", "y"]')).toThrow(/line 3/);
    expect(() => parseCast('{"version": 2, "width": 80, "height": 24}\n[1, "i", "x"]')).toThrow(/no output/);
  });
});

describe('castPlainText', () => {
  it('drops escape sequences and carriage returns and keeps line breaks', () => {
    expect(castPlainText('\u001b[1;32mfile\u001b[0m\r\n\u001b]0;title\u0007ok\r\n')).toBe('file\nok\n');
  });
});

describe('castFigureHtml', () => {
  const html = castFigureHtml(parseCast(v2), 'A terminal session');

  it('holds the whole transcript as text, so the page reads without scripts', () => {
    expect(html).toContain('<figure class="cast">');
    expect(html).toContain('$ ls\nfile\n');
    expect(html).toMatch(/<pre class="cast-screen" role="region" tabindex="0" aria-labelledby="(cast-\d+)">[^]*<figcaption id="\1">A terminal session<\/figcaption>/);
    expect(html).not.toContain('\u001b');
  });

  it('carries the timeline as inert JSON that cannot close its own element', () => {
    const tricky = castFigureHtml(parseCast('{"version": 2, "width": 1, "height": 1}\n[0, "o", "</script><b>"]'), 'T');
    expect(tricky).not.toContain('</script><b>');
    expect(tricky).toContain('\\u003c/script>');
  });

  it('escapes the title and the transcript', () => {
    expect(castFigureHtml(parseCast('{"version": 2, "width": 1, "height": 1}\n[0, "o", "<i>"]'), 'a & b')).toContain('&lt;i&gt;');
    expect(html).not.toContain('<i>');
    expect(castFigureHtml(parseCast(v2), 'a & b')).toContain('a &amp; b');
  });

  it('rejects an empty title', () => {
    expect(() => castFigureHtml(parseCast(v2), ' ')).toThrow(/title/);
  });
});

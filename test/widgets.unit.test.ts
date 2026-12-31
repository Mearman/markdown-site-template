import { join } from 'node:path';

import rehypeStringify from 'rehype-stringify';
import { unified } from 'unified';
import { describe, expect, it } from 'vitest';

import { chartFigureHtml, chartSvg, chartTable, readChart } from '../src/lib/widgets/chart';
import { parseCsv } from '../src/lib/widgets/csv';
import { extractCharts, resolveAssetPath } from '../src/lib/widgets/directive';
import { isPhotoLink, photoFromHtml, photoImageAttributes, photoLinksOf } from '../src/lib/widgets/photo';
import { checkRaster } from '../src/lib/widgets/raster';
import { checkDriveId, drivePreviewUrl, driveVideoElement, driveVideoId, videoFallback } from '../src/lib/widgets/video';

const firstValue = 10;
const secondValue = 20;
const spec = { kind: 'bar', x: 'month', y: ['mm'] } as const;
const csv = 'month,mm\nJan,10\nFeb,"2,0"\n';

describe('csv', () => {
  it('parses quotes, doubled quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x,y","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x,y', 'he said "hi"']]);
    expect(() => parseCsv('a,"b')).toThrow(/unclosed/);
  });
});

describe('chart', () => {
  it('reads, tabulates and draws deterministically', () => {
    const good = readChart('month,mm\nJan,10\nFeb,20\n', spec);
    expect(good.series[0]?.values).toEqual([firstValue, secondValue]);
    expect(chartTable(good, spec)).toContain('| Jan | 10 |');
    const svg = chartSvg(good, spec, 'Rainfall');
    expect(svg).toBe(chartSvg(good, spec, 'Rainfall'));
    expect(svg).toContain('<title id="t">Rainfall</title>');
    expect(svg).toContain('<rect');
    expect(chartSvg(good, { ...spec, kind: 'line' }, 'Rainfall')).toContain('<polyline');
  });

  describe('legend', () => {
    const twoSpec = { kind: 'bar', x: 'graph', y: ['in graph', 'expanded'] } as const;
    const two = readChart('graph,in graph,expanded\nKarate,34,68\nLes Mis,77,154\n', twoSpec);

    /* The fill of each series as drawn: bars are emitted series by series, one per category. */
    function drawnFills(svg: string, categories: number): string[] {
      const fills = [...svg.matchAll(/<rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*" fill="([^"]+)"\/>/g)].map((match) => match[1]);

      return fills.filter((_fill, index) => index % categories === 0).flatMap((fill) => (fill === undefined ? [] : [fill]));
    }

    it('names every series beside a swatch of the colour it is drawn in when there are two or more', () => {
      const figure = chartFigureHtml(two, twoSpec, 'Nodes');
      const legend = /<ul class="chart-legend"[^>]*>(.*?)<\/ul>/s.exec(figure)?.[1];
      expect(legend).toBeDefined();
      const entries = [...(legend ?? '').matchAll(/<li><svg[^>]*><rect[^>]*fill="([^"]+)"[^>]*\/><\/svg>([^<]*)<\/li>/g)];
      expect(entries.map((entry) => entry[2])).toEqual(two.series.map((series) => series.name));
      expect(entries.map((entry) => entry[1])).toEqual(drawnFills(chartSvg(two, twoSpec, 'Nodes'), two.categories.length));
      const line = chartFigureHtml(two, { ...twoSpec, kind: 'line' }, 'Nodes');
      const strokes = [...chartSvg(two, { ...twoSpec, kind: 'line' }, 'Nodes').matchAll(/<polyline[^>]*stroke="([^"]+)"/g)].map((match) => match[1]);
      expect([...line.matchAll(/<li><svg[^>]*><rect[^>]*fill="([^"]+)"/g)].map((match) => match[1])).toEqual(strokes);
    });

    it('draws no legend for a single series', () => {
      const one = readChart('month,mm\nJan,10\nFeb,20\n', spec);
      const figure = chartFigureHtml(one, spec, 'Rainfall');
      expect(figure).not.toContain('chart-legend');
      expect(figure).toContain(chartSvg(one, spec, 'Rainfall'));
    });

    it('escapes series names in the legend', () => {
      const odd = readChart('x,a<b,c\n1,2,3\n', { kind: 'bar', x: 'x', y: ['a<b', 'c'] });
      expect(chartFigureHtml(odd, { kind: 'bar', x: 'x', y: ['a<b', 'c'] }, 'Odd')).toContain('</svg>a&lt;b</li>');
    });
  });

  it('fails on a missing column and on a non-number', () => {
    expect(() => readChart(csv, spec)).toThrow(/not a number/);
    expect(() => readChart('month,mm\nJan,1\n', { ...spec, y: ['nope'] })).toThrow(/no column "nope"/);
  });
});

describe('video', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';

  it('validates the Drive id and builds the preview URL and fallback', () => {
    expect(drivePreviewUrl(id)).toBe(`https://drive.google.com/file/d/${id}/preview`);
    expect(() => checkDriveId('short')).toThrow(/not a Google Drive/);
    expect(videoFallback({ caption: 'Demo', description: 'It spins.', id })).toContain('<details>');
    expect(() => videoFallback({ caption: 'Demo', description: ' ', id })).toThrow(/description/);
  });

  it('reads the id from every Drive file link form', () => {
    expect(driveVideoId(`https://drive.google.com/file/d/${id}/view`)).toBe(id);
    expect(driveVideoId(`https://drive.google.com/file/d/${id}/view?usp=sharing`)).toBe(id);
    expect(driveVideoId(`https://drive.google.com/file/u/0/d/${id}/view`)).toBe(id);
    expect(driveVideoId(`https://drive.google.com/open?id=${id}`)).toBe(id);
    expect(driveVideoId(`https://drive.google.com/open?usp=sharing&id=${id}`)).toBe(id);
  });

  it('leaves documents, folders and other hosts alone', () => {
    expect(driveVideoId(`https://docs.google.com/document/d/${id}/edit`)).toBeUndefined();
    expect(driveVideoId(`https://drive.google.com/drive/folders/${id}`)).toBeUndefined();
    expect(driveVideoId(`https://drive.google.com/drive/u/0/folders/${id}`)).toBeUndefined();
    expect(driveVideoId(`https://example.com/file/d/${id}/view`)).toBeUndefined();
    expect(driveVideoId(`http://drive.google.com/file/d/${id}/view`)).toBeUndefined();
    expect(driveVideoId('https://drive.google.com/file/d/short/view')).toBeUndefined();
    expect(driveVideoId('https://drive.google.com/open')).toBeUndefined();
  });

  it('builds a sized, lazy, titled frame with a plain link fallback', () => {
    const figure = unified().use(rehypeStringify).stringify({ children: [driveVideoElement(id, 'A demo <b>')], type: 'root' });
    expect(figure).toContain(`src="https://drive.google.com/file/d/${id}/preview"`);
    expect(figure).toContain('loading="lazy"');
    expect(figure).toContain('title="A demo <b>"');
    expect(figure).toMatch(/width="\d+"/);
    expect(figure).toMatch(/height="\d+"/);
    expect(figure).toContain(`<a href="https://drive.google.com/file/d/${id}/view">A demo &#x3C;b></a>`);
    expect(() => driveVideoElement(id, ' ')).toThrow(/caption/);
  });
});

describe('raster', () => {
  it('allows one image with alt text and rejects the rest', () => {
    expect(checkRaster('![A cable](cable.jpg)\n')).toEqual([]);
    expect(checkRaster('![](a.png)\n').map((p) => p.message).join()).toMatch(/no alt text/);
    expect(checkRaster('![a](a.png)\n![b](b.png)\n').map((p) => p.message).join()).toMatch(/at most one/);
    expect(checkRaster('![diagram](a.svg)\n')).toEqual([]);
  });
});

describe('photo', () => {
  const link = 'https://photos.app.goo.gl/AbCdEf123';
  const embed = { height: 787, url: 'https://lh3.googleusercontent.com/pw/AP1Gcz-abc_DEF', width: 920 };
  const page = `<script>[["${embed.url}",920,787,null,null],["${embed.url}",920,787,null]]</script>`;

  it('recognises the links the Share button gives and nothing else', () => {
    expect(isPhotoLink(link)).toBe(true);
    expect(isPhotoLink('https://photos.google.com/share/AF1Qip-x_y?key=abc')).toBe(true);
    expect(isPhotoLink('https://photos.google.com/photo/AF1Qip')).toBe(false);
    expect(isPhotoLink('https://example.com/photos.app.goo.gl/AbCdEf123')).toBe(false);
    expect(isPhotoLink('cable.jpg')).toBe(false);
  });

  it('reads the picture and its size out of a shared page, and reports a page without one', () => {
    expect(photoFromHtml(page)).toEqual(embed);
    expect(photoFromHtml('<html>Sign in</html>')).toBeUndefined();
  });

  it('offers smaller widths but never one wider than the picture', () => {
    const attributes = photoImageAttributes(embed, 'A remote');
    expect(attributes.src).toBe(`${embed.url}=w920`);
    expect(attributes.srcset).toBe(`${embed.url}=w480 480w, ${embed.url}=w720 720w, ${embed.url}=w920 920w`);
    expect(attributes).toMatchObject({ alt: 'A remote', height: '787', loading: 'lazy', referrerpolicy: 'no-referrer', width: '920' });
  });

  it('finds the links a body embeds as images and ignores plain links', () => {
    expect(photoLinksOf(`![a](${link})\n[b](${link})\n![c](cable.jpg)\n`)).toEqual([link]);
  });

  it('counts a photo link as a raster image, so a second one is rejected', () => {
    expect(checkRaster(`![A remote](${link})\n`)).toEqual([]);
    expect(checkRaster(`![A remote](${link})\n![Another](cable.jpg)\n`).map((p) => p.message).join()).toMatch(/at most one/);
  });
});

describe('directive asset path containment', () => {
  it('allows relative paths within the asset directory and rejects traversal or absolute paths', () => {
    const assetsDir = join(process.cwd(), 'posts/2026-02-17-example');
    expect(resolveAssetPath(assetsDir, 'nodes.csv')).toBe(join(assetsDir, 'nodes.csv'));
    expect(resolveAssetPath(assetsDir, 'sub/series.csv')).toBe(join(assetsDir, 'sub/series.csv'));
    expect(() => resolveAssetPath(assetsDir, '')).toThrow(/relative path/);
    expect(() => resolveAssetPath(assetsDir, '/etc/passwd')).toThrow(/relative path/);
    expect(() => resolveAssetPath(assetsDir, '../secret.csv')).toThrow(/escapes/);
    expect(() => resolveAssetPath(assetsDir, '.')).toThrow(/escapes/);
    expect(() =>
      extractCharts({
        body: '<!-- chart: ../outside.csv {"x":"a","y":["b"]} -->\n',
        path: 'posts/2026-02-17-example.md',
        root: process.cwd(),
      }),
    ).toThrow(/escapes/);
  });
});

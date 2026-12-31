import { describe, expect, it } from 'vitest';

import { headingItems, itemPlaces, minimapDrawing } from '../src/lib/minimap-css';
import type { ItemPlaceNames, MinimapItem } from '../src/lib/minimap-css';
import type { OutlineEntry } from '../src/lib/trail';

const one: OutlineEntry = { depth: 2, id: 'one', text: 'One' };
const oneA: OutlineEntry = { depth: 3, id: 'one-a', text: 'One a' };
const deep: OutlineEntry = { depth: 4, id: 'deep', text: 'Deep' };
const references: OutlineEntry = { depth: 2, id: 'footnote-label', text: 'References' };
const outline: readonly OutlineEntry[] = [one, oneA, deep, references];
/** How many times the long heading's phrase repeats. */
const phraseRepeats = 5;
/** How many characters a word too wide for any label has. */
const wideWord = 200;
/** How many emoji after a short phrase still fit on a line when each takes two ems, and how many, one more, do not: measured at 12.8px against 240px, the first ends at 216.1px and the second at 241.7px, so the pair holds the reserve above 1.967 and up to 2.6226 ems. */
const emojiFit = 3;
const emojiWrap = emojiFit + 1;
/** How many heading sections the fixture body holds, none of which may carry an anchor. */
const sectionCount = 4;
const names: ItemPlaceNames = { before: '--before', focused: '--focused', hotPlace: '--hot-place', lines: '--lines', own: '--own', place: '--place' };
/** The selector of the group of items the tests ask `itemPlaces` to write rules for. */
const group = '.items';

/* The shape the renderer emits, less the ids it gives the sections, which have a test of their own: each heading opens its own section, none nested in another, and only what comes before the first heading, and the references, stand outside one. */
const body = [
  '<p id="intro">Intro <a href="#one">link</a></p>',
  '<div data-heading-section=""><h2 id="one">One</h2><p>Text</p><ul><li>a</li></ul></div>',
  '<div data-heading-section=""><h3 id="one-a">One a</h3><img src="x.png" alt=""></div>',
  '<div data-heading-section=""><h4 id="deep">Deep</h4><p>Deeper</p></div>',
  '<div data-heading-section=""><h2 id="unlisted">Unlisted</h2></div>',
  '<section data-footnotes=""><h2 id="footnote-label">References</h2><ol><li id="fn-1">ref</li></ol></section>',
].join('');

describe('minimapDrawing', () => {
  const drawing = minimapDrawing(body, outline);

  const order = ['block', 'heading:one', 'block', 'block', 'heading:one-a', 'block', 'heading:deep', 'block', 'heading:footnote-label'];

  it('lists the blocks and the outline headings in the order they stand, walking into sections', () => {
    expect(drawing.items.map((item) => (item.kind === 'heading' ? `heading:${item.entry.id}` : 'block'))).toEqual(order);
  });

  it('draws a heading of a level the outline does not list as a block', () => {
    const levels = minimapDrawing('<h5 id="five">Five</h5><h6 id="six">Six</h6>', []);

    expect(levels.items.map((item) => item.kind)).toEqual(['block', 'block']);
  });

  it('leaves out a heading the outline does not list, and the reference list inside the references', () => {
    expect(drawing.items).toHaveLength(order.length);
    expect(drawing.html).not.toContain(`anchor-name: --minimap-item-${String(order.length)}`);
    expect(drawing.html).toContain('<h2 id="minimap-copy-unlisted">Unlisted</h2>');
    expect(drawing.html).toContain('<ol><li id="minimap-copy-fn-1">ref</li></ol>');
  });

  it('names every item as an anchor by its place among the items', () => {
    drawing.items.forEach((item, index) => {
      expect(item.anchor).toBe(`--minimap-item-${String(index)}`);
      expect(drawing.html).toContain(`anchor-name: ${item.anchor}`);
    });
  });

  it('puts each anchor on the element of its item and on no wrapper', () => {
    expect(drawing.html).toContain('<p id="minimap-copy-intro" style="anchor-name: --minimap-item-0">');
    expect(drawing.html).toContain('<h2 id="minimap-copy-one" style="anchor-name: --minimap-item-1">One</h2>');
    expect(drawing.html).toContain('<ul style="anchor-name: --minimap-item-3">');
    expect(drawing.html).toContain('<h4 id="minimap-copy-deep" style="anchor-name: --minimap-item-6">Deep</h4>');
    expect(drawing.html.match(/<div data-heading-section="">/gu)).toHaveLength(sectionCount);
    expect(drawing.html).toContain('<section data-footnotes="">');
  });

  it('renames every id and the fragments that refer to one, so none clashes with the real ones', () => {
    expect(drawing.html).not.toMatch(/ id="(?!minimap-copy-)/u);
    expect(drawing.html).toContain(' id="minimap-copy-one"');
    expect(drawing.html).toContain('href="#minimap-copy-one"');
  });

  it('renames what a figure styles and refers to by id along with the id, so the copy lays out as the real one does', () => {
    const figure = minimapDrawing(
      '<figure id="d"><style>#d{container-type:inline-size}#d>.wide{display:none}</style><svg role="img" aria-labelledby="d-title" aria-describedby="d-desc"><defs><marker id="d-arrow"></marker></defs><title id="d-title">t</title><desc id="d-desc">x</desc><path marker-end="url(#d-arrow)" /></svg><p id="d-note">n</p></figure>',
      [],
    ).html;

    expect(figure).toContain(' id="minimap-copy-d"');
    expect(figure).toContain('#minimap-copy-d{container-type:inline-size}#minimap-copy-d>.wide{display:none}');
    expect(figure).toContain('aria-labelledby="minimap-copy-d-title"');
    expect(figure).toContain('aria-describedby="minimap-copy-d-desc"');
    expect(figure).toContain('url(#minimap-copy-d-arrow)');
    expect(figure).toContain(' id="minimap-copy-d-note"');
    expect(figure).not.toMatch(/#d[^-\w]/u);
  });

  it('loads pictures lazily', () => {
    expect(drawing.html).toContain('loading="lazy"');
  });

  it('keeps the box of a frame but gives it no source', () => {
    const framed = minimapDrawing('<iframe src="https://example.com/preview" width="640" height="360"></iframe>', []);

    expect(framed.html).toContain('width="640"');
    expect(framed.html).toContain('height="360"');
    expect(framed.html).not.toContain('src=');
  });

  it('takes the source from frames alone', () => {
    expect(drawing.html).toContain('src="x.png"');
  });

  it('draws nothing but headings from a section nested in the references', () => {
    const nested = minimapDrawing('<section data-footnotes=""><h2 id="footnote-label">References</h2><div data-heading-section=""><p>x</p></div></section>', [references]);

    expect(nested.items.map((item) => item.kind)).toEqual(['heading']);
  });

  it('keeps each script where it stands but lets none run, keeps the data ones, and lists none as an item', () => {
    const scripted = minimapDrawing('<figure class="cast"><script type="application/json">{}</script></figure><script>run()</script><p>x</p>', []);

    expect(scripted.html).toContain('<script type="application/json">{}</script>');
    expect(scripted.html).toContain('<script type="text/plain">run()</script>');
    expect(scripted.items.map((item) => item.kind)).toEqual(['block', 'block']);
  });

  it('gives an outline heading inside a block a bar of its own after the block', () => {
    const quoted = minimapDrawing('<blockquote><h2 id="one">One</h2></blockquote><p>x</p>', [one]);

    expect(quoted.items.map((item) => item.kind)).toEqual(['block', 'heading', 'block']);
    expect(quoted.html).toContain('style="anchor-name: --minimap-item-1">One</h2>');
  });

  it('gives a heading that opens a section, the references included, the section to link to, and one inside a block none', () => {
    const sectioned = minimapDrawing('<div data-heading-section="" id="at:one"><h2 id="one">One</h2><blockquote><h3 id="one-a">One a</h3></blockquote></div><section data-footnotes="" id="at:footnote-label"><h2 id="footnote-label">References</h2></section>', [one, oneA, references]);

    expect(sectioned.items.flatMap((item) => (item.kind === 'heading' ? [item.section] : []))).toEqual(['at:one', undefined, 'at:footnote-label']);
  });

  it('renames an id whatever characters it holds, and leaves alone what refers to no id of the copy', () => {
    const copy = minimapDrawing('<style>#fa{color:#fafafa}</style><p id="fa"><a href="#fa">a</a><a href="#far">b</a><a href="page#fa">c</a></p><p id="fn-c++"><a href="#fn-c++">d</a></p>', []).html;

    expect(copy).toContain('#minimap-copy-fa{color:#fafafa}');
    expect(copy).toContain('href="#minimap-copy-fa"');
    expect(copy).toContain('href="#far"');
    expect(copy).toContain('href="page#fa"');
    expect(copy).toContain('href="#minimap-copy-fn-c++"');
    expect(minimapDrawing('<a href="#">top</a>', []).html).toContain('href="#"');
  });

  it('walks past the line breaks the renderer leaves between elements', () => {
    const spaced = minimapDrawing('<p>a</p>\n<div data-heading-section="">\n<h2 id="one">One</h2>\n<p>t</p>\n</div>\n', [one]);

    expect(spaced.items.map((item) => item.kind)).toEqual(['block', 'heading', 'block']);
  });

  it('keeps a style an item already has', () => {
    const styled = minimapDrawing('<p style="color: red">x</p>', []);

    expect(styled.html).toContain('style="color: red; anchor-name: --minimap-item-0"');
  });

  it('joins a style that already ends in a semicolon with one semicolon', () => {
    const styled = minimapDrawing('<p style="color: red;">x</p>', []);

    expect(styled.html).toContain('style="color: red; anchor-name: --minimap-item-0"');
  });

  it('ignores the space round a style an item already has', () => {
    const styled = minimapDrawing('<p style=" color: red; ">x</p>', []);

    expect(styled.html).toContain('style="color: red; anchor-name: --minimap-item-0"');
  });
});

/** The rule `itemPlaces` writes for an item itself: its number, the label lines above it and, for a heading, the lines of its own label. */
const itemRule = new RegExp(`^\\${group} > :nth-child\\(\\d+\\) \\{ ${names.place}: ([-0-9.]+); ${names.before}: \\d+(?:; ${names.own}: \\d+)? \\}$`, 'u');

/** The numbers `itemPlaces` gives the items, one for each, in order. */
const placesOf = (items: readonly MinimapItem[]): readonly string[] =>
  itemPlaces(items, group, names)
    .split('\n')
    .flatMap((line) => {
      const place = itemRule.exec(line)?.[1];

      return place === undefined ? [] : [place];
    })
    /* A heading's label has a rule of the same form, after the items'. */
    .slice(0, items.length);

describe('itemPlaces', () => {
  it('writes the count of label lines, each item\'s number and the lines above it, what each item and label points at, and the focus flags', () => {
    const items: readonly MinimapItem[] = [
      { anchor: '--a', kind: 'block' },
      { anchor: '--b', entry: one, kind: 'heading' },
      { anchor: '--c', kind: 'block' },
      { anchor: '--d', entry: oneA, kind: 'heading' },
    ];
    const css = itemPlaces(items, group, names);

    expect(css.split('\n')).toEqual([
      ':has(> .items) { --lines: 2 }',
      '.items > :nth-child(1) { --place: -0.5; --before: 0 }',
      '.items > :nth-child(2) { --place: 0; --before: 0; --own: 1 }',
      '.items > :nth-child(3) { --place: 0.5; --before: 1 }',
      '.items > :nth-child(4) { --place: 1; --before: 1; --own: 1 }',
      '.items > :nth-child(5) { --place: 0; --before: 0; --own: 1 }',
      '.items > :nth-child(6) { --place: 1; --before: 1; --own: 1 }',
      '.items > :nth-child(7) { --place: -0.5; --before: 0 }',
      '.items > :nth-child(8) { --place: 0; --before: 0; --own: 1 }',
      '.items > :nth-child(9) { --place: 0.5; --before: 1 }',
      '.items > :nth-child(10) { --place: 1; --before: 1; --own: 1 }',
      '.items:has(> :nth-child(1) :focus-visible) { --hot-place: -0.5 }',
      '.items:has(> :nth-child(2) :focus-visible) { --hot-place: 0 }',
      '.items:has(> :nth-child(3) :focus-visible) { --hot-place: 0.5 }',
      '.items:has(> :nth-child(4) :focus-visible) { --hot-place: 1 }',
      '@media (hover: hover) {',
      '.items:has(> :nth-child(1):hover) { --hot-place: -0.5 }',
      '.items:has(> :nth-child(2):hover) { --hot-place: 0 }',
      '.items:has(> :nth-child(3):hover) { --hot-place: 0.5 }',
      '.items:has(> :nth-child(4):hover) { --hot-place: 1 }',
      '.items:has(> :nth-child(5):hover) { --hot-place: 0 }',
      '.items:has(> :nth-child(6):hover) { --hot-place: 1 }',
      '}',
      '.items:has(> :nth-child(2) :focus-visible) > :nth-child(5) { --focused: 1 }',
      '.items:has(> :nth-child(4) :focus-visible) > :nth-child(6) { --focused: 1 }',
    ]);
  });

  it('counts the lines of every label, a long heading\'s two included', () => {
    const long: OutlineEntry = { depth: 2, id: 'long', text: 'Too dangerous to release, just dangerous enough to advertise' };
    const css = itemPlaces([{ anchor: '--a', entry: long, kind: 'heading' }, { anchor: '--b', kind: 'block' }, { anchor: '--c', entry: one, kind: 'heading' }], group, names);

    expect(css).toContain(':has(> .items) { --lines: 3 }');
    /* The block and the second heading stand below the two lines of the first. */
    expect(css).toContain('.items > :nth-child(2) { --place: 0.5; --before: 2 }');
    expect(css).toContain('.items > :nth-child(1) { --place: 0; --before: 0; --own: 2 }');
    expect(css).toContain('.items > :nth-child(3) { --place: 1; --before: 2; --own: 1 }');
    expect(css).toContain('.items > :nth-child(5) { --place: 1; --before: 2; --own: 1 }');
  });

  it('spreads the blocks between two headings evenly between the headings\' numbers, to four decimal places', () => {
    const items: readonly MinimapItem[] = [
      { anchor: '--a', entry: one, kind: 'heading' },
      { anchor: '--b', kind: 'block' },
      { anchor: '--c', kind: 'block' },
      { anchor: '--d', entry: oneA, kind: 'heading' },
    ];

    expect(placesOf(items)).toEqual(['0', '0.3333', '0.6667', '1']);
  });

  it('spreads the blocks after the last heading, and the blocks of an article with no heading', () => {
    expect(placesOf([{ anchor: '--a', entry: one, kind: 'heading' }, { anchor: '--b', kind: 'block' }, { anchor: '--c', kind: 'block' }])).toEqual(['0', '0.3333', '0.6667']);
    expect(placesOf([{ anchor: '--a', kind: 'block' }, { anchor: '--b', kind: 'block' }])).toEqual(['-0.6667', '-0.3333']);
  });

  const lineCount = (text: string): string | undefined => {
    const entry: OutlineEntry = { depth: 2, id: 'long', text };
    const css = itemPlaces([{ anchor: '--a', entry, kind: 'heading' }], group, names);

    return new RegExp(`${names.lines}: (\\d+)`, 'u').exec(css)?.[1];
  };

  it('reckons the lines of a label by wrapping its heading in the site font', () => {
    /* The first two are long enough that a count of characters would be tempted to wrap them, yet the font fits them on one line. */
    expect(lineCount('When a customer becomes a competitor')).toBe('1');
    expect(lineCount('Why does Instagram need my birthday')).toBe('1');
    expect(lineCount('Too dangerous to release, just dangerous enough to advertise')).toBe('2');
    expect(lineCount('A fairly long heading '.repeat(phraseRepeats).trim())).toBe('3');
  });

  it('gives a heading a line even where its text is empty, and lets a word wider than the label overflow on a line of its own', () => {
    expect(lineCount('')).toBe('1');
    expect(lineCount('x'.repeat(wideWord))).toBe('1');
    expect(lineCount(`short ${'x'.repeat(wideWord)}`)).toBe('2');
  });

  it('reserves about two ems for a character the font has no advance for', () => {
    expect(lineCount(`A heading with an emoji ${'\u{1F600}'.repeat(emojiFit)}`)).toBe('1');
    expect(lineCount(`A heading with an emoji ${'\u{1F600}'.repeat(emojiWrap)}`)).toBe('2');
  });

  it('wraps at the width of the label less its padding, in its type size', () => {
    /* Measured in the site font at 12.8px against a line of 15rem: the first is 239.80px and fits, the second 240.33px and does not. */
    expect(lineCount('alpha beta gamma delta epsilon zeta as by')).toBe('1');
    expect(lineCount('alpha beta gamma delta epsilon zeta an of')).toBe('2');
  });
});

describe('headingItems', () => {
  it('lists the headings in order, which is the order the labels are rendered and addressed in', () => {
    const items: readonly MinimapItem[] = [{ anchor: '--a', entry: one, kind: 'heading' }, { anchor: '--b', kind: 'block' }, { anchor: '--c', entry: oneA, kind: 'heading' }];

    expect(headingItems(items).map(({ entry }) => entry.id)).toEqual(['one', 'one-a']);
    expect(headingItems([])).toEqual([]);
  });
});

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parse } from 'opentype.js';

/* Regenerates the advance widths and kerning pairs that src/lib/quality/title-lines.ts wraps titles with, from the Ubuntu files the site's typeface package ships (`@fontsource/ubuntu`, the same files the OpenGraph cards draw with). Usage: pnpm generate:font (also run during prepare). The site loads one weight of Ubuntu, 300 (`app/layout.tsx`), and the browser draws every weight with it, the pinned title's 500 included (a weight under 600 is not synthesised bold), so that weight is read: the Latin subset for its glyphs and kerning, and the Latin Extended subset for the advance of any character the Latin subset lacks. The browser loads each subset as its own face, so kerning only applies between two characters of the Latin subset, and only Latin pairs are recorded. Widths are in font units; the wrapper scales them by the font size over `unitsPerEm`. */

const root = join(import.meta.dirname, '..');
const files = join(root, 'node_modules/@fontsource/ubuntu/files');
const titleFontPath = join(root, 'node_modules/.cache/site-data/pinned-title-font.json');

function load(name: string): ReturnType<typeof parse> {
  const bytes = readFileSync(join(files, name));

  return parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function characters(font: ReturnType<typeof parse>): string[] {
  const found: string[] = [];
  for (let index = 0; index < font.glyphs.length; index += 1) {
    for (const unicode of font.glyphs.get(index).unicodes) {
      found.push(String.fromCodePoint(unicode));
    }
  }

  /* Control characters map to empty glyphs but are never drawn in a title. */
  return [...new Set(found.filter((character) => !/\p{Cc}/u.test(character)))].sort();
}

const latin = load('ubuntu-latin-300-normal.woff');
const extended = load('ubuntu-latin-ext-300-normal.woff');
if (latin.unitsPerEm !== extended.unitsPerEm) {
  throw new Error('the Latin and Latin Extended subsets use different units per em');
}
const advances: Record<string, number> = {};
for (const [font, chars] of [[extended, characters(extended)], [latin, characters(latin)]] as const) {
  for (const char of chars) {
    const { advanceWidth } = font.charToGlyph(char);
    if (advanceWidth === undefined) {
      throw new Error(`the glyph for "${char}" has no advance width`);
    }
    advances[char] = advanceWidth;
  }
}
const latinCharacters = characters(latin);
const kerning: Record<string, number> = {};
for (const left of latinCharacters) {
  for (const right of latinCharacters) {
    const value = latin.getKerningValue(latin.charToGlyph(left), latin.charToGlyph(right));
    if (value !== 0) {
      kerning[`${left}${right}`] = value;
    }
  }
}
/* Pairs in code unit order, so a regeneration changes only what the font changed. A list of pairs rather than an object, because an object puts integer-like keys such as "4" before every other key. */
function sorted(record: Readonly<Record<string, number>>): [string, number][] {
  return Object.entries(record).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}
const output = `${JSON.stringify({ advances: sorted(advances), kerning: sorted(kerning), unitsPerEm: latin.unitsPerEm }, null, 2)}\n`;
if (!existsSync(titleFontPath) || readFileSync(titleFontPath, 'utf8') !== output) {
  mkdirSync(dirname(titleFontPath), { recursive: true });
  writeFileSync(titleFontPath, output);
}
process.stdout.write(`generate-title-font: wrote ${String(Object.keys(advances).length)} advances and ${String(Object.keys(kerning).length)} kerning pairs to ${titleFontPath}\n`);

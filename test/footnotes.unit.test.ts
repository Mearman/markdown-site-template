import { describe, expect, it } from 'vitest';

import { checkFootnotes } from '../src/lib/footnotes';

const good = [
  'Theory is the point.[^naur] The symposium met in 1958.[^npl] Consciousness came later.[^jaynes]',
  '',
  '[^naur]: P. Naur, "Programming as theory building," *Microprocess. Microprogram.*, vol. 15, no. 5, pp. 253-261, 1985. [Online]. Available: https://example.org/naur.pdf. Archived: https://web.archive.org/web/2023/https://example.org/naur.pdf',
  '[^npl]: "Mechanisation of thought processes," *Nature*, vol. 183, pp. 225-226, 1959.',
  '[^jaynes]: J. Jaynes, *The Origin of Consciousness in the Breakdown of the Bicameral Mind*. Boston, MA, USA: Houghton Mifflin, 1976.',
].join('\n');

const messages = (body: string): string[] => checkFootnotes(body).map((problem) => problem.message);

describe('checkFootnotes', () => {
  it('accepts IEEE-shaped definitions that are all used', () => {
    expect(messages(good)).toEqual([]);
  });

  it('accepts a document with no footnotes', () => {
    expect(messages('Just prose.\n')).toEqual([]);
  });

  it('flags a reference with no definition and a definition nothing cites', () => {
    const body = 'Cited.[^missing]\n\n[^unused]: A. Author, "A title," *Venue*, 2020.\n';
    expect(messages(body)).toEqual([expect.stringContaining('[^missing] has no definition'), expect.stringContaining('[^unused] is defined but never cited')]);
  });

  it('flags a definition without a year or without a title', () => {
    expect(messages('See.[^a]\n\n[^a]: A. Author, "A title," *Venue*.\n')).toEqual([expect.stringContaining('year')]);
    expect(messages('See.[^a]\n\n[^a]: A. Author, Venue, 2020.\n')).toEqual([expect.stringContaining('title')]);
  });

  it('requires "[Online]. Available:" before a web address, and an archive snapshot beside it', () => {
    const noOnline = 'See.[^a]\n\n[^a]: A. Author, "A title," *Venue*, 2020. https://example.org/x\n';
    expect(messages(noOnline)).toEqual([expect.stringContaining('[Online]. Available:'), expect.stringContaining('archive')]);
    const noArchive = 'See.[^a]\n\n[^a]: A. Author, "A title," *Venue*, 2020. [Online]. Available: https://example.org/x\n';
    expect(messages(noArchive)).toEqual([expect.stringContaining('archive')]);
  });

  it('counts a link written as markdown the same as a bare address', () => {
    const body = 'See.[^a]\n\n[^a]: A. Author, "A title," *Venue*, 2020. [Online]. Available: [example.org](https://example.org/x). Archived: [snapshot](https://web.archive.org/web/2023/https://example.org/x)\n';
    expect(messages(body)).toEqual([]);
  });
});

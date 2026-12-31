import { describe, expect, it } from 'vitest';

import { extractProse, placeholder, quotedMask } from '../src/lib/prose/extract';
import { sentences, tokenise } from '../src/lib/prose/text';

function texts(source: string): readonly string[] {
  return extractProse('posts/2024-05-01-a.md', source).segments.map((segment) => segment.text);
}

const fence = '```';

describe('extractProse', () => {
  it('reads the title and description from the front matter and nothing else from it', () => {
    const document = extractProse('posts/2024-05-01-a.md', '---\ntitle: The title\ndescription: "The description."\ntags: [secret]\n---\nBody.\n');

    const lines = { body: 6, description: 3, title: 2 };

    expect(document.segments.map((segment) => [segment.kind, segment.text, segment.lines[0], segment.columns[0]])).toEqual([
      ['title', 'The title', lines.title, 'title: '.length + 1],
      ['description', 'The description.', lines.description, 'description: "'.length + 1],
      ['paragraph', 'Body.', lines.body, 1],
    ]);
  });

  it('reads a level-one heading as a title and lower ones as headings', () => {
    expect(extractProse('posts/2024-05-01-a.md', '# Top\n\n## Section\n').segments.map((segment) => segment.kind)).toEqual(['title', 'heading']);
  });

  it('reads a level-one heading that repeats the front-matter title once', () => {
    expect(texts('---\ntitle: The title\n---\n# The title\n\n# Another title\n')).toEqual(['The title', 'Another title']);
  });

  it('leaves out code blocks, maths, HTML, block quotes and tables', () => {
    const source = [`${fence}ts\nconst colour = 1;\n${fence}`, '$$\nx^2\n$$', '<!-- cast: demo.cast {} -->', '<div>markup</div>', '> Quoted words.', '| a | b |\n| - | - |\n| 1 | 2 |', 'Kept.'].join('\n\n');

    expect(texts(source)).toEqual(['Kept.']);
  });

  it('replaces inline code, maths, images, bare URLs, inline HTML and emoji shortcodes with one placeholder each', () => {
    expect(texts('Run `make`, see $x$, ![alt](a.png), https://example.com, <b>x</b> and :smile: here.')).toEqual([`Run ${placeholder}, see ${placeholder}, ${placeholder}, ${placeholder}, ${placeholder}x${placeholder} and ${placeholder} here.`]);
  });

  it('keeps the text of a link but not its target, and drops footnote references (defined or bare) but keeps footnote text', () => {
    expect(texts('Read [the guide](https://example.com/guide) now.[^1] Also.[^shared]\n\n[^1]: Smith, [Guide](https://example.com/a), 2020.')).toEqual(['Read the guide now. Also.', 'Smith, Guide, 2020.']);
  });

  it('reads list items as paragraphs', () => {
    expect(texts('- One item.\n- Two items.')).toEqual(['One item.', 'Two items.']);
  });

  it('maps each character to its line and column in the file', () => {
    const source = '---\ntitle: T\n---\n\nSome *emphasis* here.\n';
    const [segment] = extractProse('posts/2024-05-01-a.md', source).segments.slice(1);
    const index = segment?.text.indexOf('here') ?? -1;
    const line = source.slice(0, source.indexOf('here')).split('\n');

    expect([segment?.lines[index], segment?.columns[index]]).toEqual([line.length, (line.at(-1)?.length ?? 0) + 1]);
  });
});

describe('quotedMask', () => {
  it('marks the text between straight or curly double quotation marks, not the marks, and not after an unclosed one', () => {
    const text = 'a "bc" d \u201Ce\u201D "f';
    const mask = quotedMask(text);
    const marked = text
      .split('')
      .filter((_, index) => mask[index] === true)
      .join('');

    expect(marked).toBe('bce');
  });
});

describe('tokenise', () => {
  it('classifies words, compounds, acronyms, identifiers and placeholders', () => {
    expect(tokenise(`It's well-known: the API's camelCase file.ts at v2 in ${placeholder}.`).map((token) => [token.text, token.shape])).toEqual([
      ["It's", 'word'],
      ['well-known', 'compound'],
      ['the', 'word'],
      ["API's", 'acronym'],
      ['camelCase', 'identifier'],
      ['file.ts', 'identifier'],
      ['at', 'word'],
      ['v2', 'identifier'],
      ['in', 'word'],
      [placeholder, 'placeholder'],
    ]);
  });
});

describe('sentences', () => {
  it('ends a sentence at a stop before a capital, but not after an abbreviation or inside a name', () => {
    expect(sentences('It ran. Then it stopped, e.g. Monday. Node.js works! Is it? Yes.').map((sentence) => sentence.text)).toEqual(['It ran.', 'Then it stopped, e.g. Monday.', 'Node.js works!', 'Is it?', 'Yes.']);
  });
});

import { describe, expect, it } from 'vitest';

import { checkDocument, colemanLiau, hardSentenceWords, isPassive, maxParagraphWords, maxReadingGrade, minSentencesForMetrics, rules, softSentenceWords } from '../src/lib/prose/check';
import { extractProse } from '../src/lib/prose/extract';
import { loadResources } from '../src/lib/prose/resources';

const resources = loadResources(process.cwd());

/* The dashes and quotation marks the rules look for, as escapes so this file holds none of them. */
const emDash = '\u2014';
const enDash = '\u2013';
const doubleHyphen = '-'.repeat('--'.length);
const rightSingle = '\u2019';
const leftDouble = '\u201C';
const rightDouble = '\u201D';

function document(body: string): string {
  return `---\ntitle: A test page\n---\n# A test page\n\n${body}\n`;
}

function ruleIds(body: string): readonly string[] {
  return checkDocument(extractProse('posts/2024-05-01-a-test-page.md', document(body)), resources).map((finding) => finding.rule);
}

/** Words the dictionary holds, to build sentences of a chosen length without tripping the spelling rules. */
const filler = ['the', 'small', 'tool', 'reads', 'each', 'file', 'and', 'then', 'writes', 'a', 'line'];

function sentenceOf(words: number): string {
  const text = Array.from({ length: words }, (_, index) => filler[index % filler.length] ?? 'the').join(' ');

  return `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}.`;
}

/* The document metric fixtures have the fewest sentences the metrics judge; the failing ones hold one special sentence more than the threshold allows and the passing ones exactly as many as it allows. */
const shortWords = 8;
const longSentence = sentenceOf(softSentenceWords + 1);
const longShareFail = 4;
const longShareTolerated = 3;
const passiveSentence = 'The file was written by the tool.';
const passiveFail = 3;
const passiveTolerated = 2;

/* One sentence per paragraph, so no paragraph is long. */
function sentencesWith(count: number, special: string): string {
  return [...Array.from({ length: count }, () => special), ...Array.from({ length: minSentencesForMetrics - count }, () => sentenceOf(shortWords))].join('\n\n');
}

/* Five-word sentences, so only the paragraph is long, and any words left over in a last short sentence. */
const paragraphSentenceWords = 5;

function paragraphOf(words: number): string {
  const sentenceTotal = Math.floor(words / paragraphSentenceWords);
  const rest = words - sentenceTotal * paragraphSentenceWords;

  return [...Array.from({ length: sentenceTotal }, () => sentenceOf(paragraphSentenceWords)), ...(rest > 0 ? [sentenceOf(rest)] : [])].join(' ');
}

function repeated(sentence: string): string {
  return Array.from({ length: minSentencesForMetrics }, () => sentence).join(' ');
}

interface Case {
  readonly fail: readonly string[];
  readonly pass: readonly string[];
}

/* For every rule, bodies that break it and nearby bodies that do not. Each failing body breaks only the rule named. */
const cases: Readonly<Record<string, Case>> = {
  'a-an': {
    fail: ['It took an user an hour.', 'It is a apple.', 'It ran on a MIT course.', 'It is a unimportant detail.', 'A apple fell.'],
    pass: ['It took a user an hour.', 'It is an apple from an MIT course.', 'It needs a README and an M-byte buffer on a LAN.', 'It is an unimportant detail with an unintended effect.', 'It is an onerous step under an EU rule.', 'Plan A is cheaper than plan B.', 'It is a unique, unified and universal unit on a unikernel.'],
  },
  'confused-word': { fail: ["It has it's own room.", 'It is more then that.', 'We could of gone.', 'Their is a cat.'], pass: ['It has its own room.', 'It is more than that, and then some.', 'We could have gone.', 'There is a cat.', 'One thread starts and the other then waits.'] },
  'curly-quote': { fail: [`It${rightSingle}s fine.`, `She said ${leftDouble}hello${rightDouble}.`], pass: ["It's fine.", 'She said "hello".'] },
  'doubled-punctuation': { fail: ['Wait,, what.', 'It ended,.', 'Stop!!'], pass: ['Wang et al., 2026.', 'Wait... what.', 'She read "Is it fair?", a short story.'] },
  'long-sentence-share': { fail: [sentencesWith(longShareFail, longSentence)], pass: [sentencesWith(longShareTolerated, longSentence)] },
  'missing-space-after-stop': { fail: ['It ended.Then it began.'], pass: ['It ended. Then it began.', 'Use Node.js here, then read the README.md file.'] },
  'paragraph-length': { fail: [paragraphOf(maxParagraphWords + 1)], pass: [paragraphOf(maxParagraphWords)] },
  'passive-share': { fail: [sentencesWith(passiveFail, passiveSentence)], pass: [sentencesWith(passiveTolerated, passiveSentence)] },
  'reading-grade': { fail: [repeated('Comprehensive documentation necessitates extraordinary organisational responsibility.')], pass: [repeated('The cat sat on the mat and then it ran off.')] },
  'repeated-word': { fail: ['It is is fine.', 'The the end came.'], pass: ['That, that is it.', 'It ended in [In the Land of Code](other.md).', 'We saw it. It worked.'] },
  'sentence-length': { fail: [sentenceOf(hardSentenceWords + 1)], pass: [sentenceOf(hardSentenceWords)] },
  'sentence-lowercase-start': { fail: ['It ended. then it began.'], pass: ['It ended. Then it began.', 'Use a tool, e.g. this one, or the other.', 'It ended. pnpm then began.'] },
  'space-before-punctuation': { fail: ['Hello , world.', 'Is it ?'], pass: ['Hello, world.', 'Run `make` .'] },
  'spelling-american': { fail: ['The color is red.', 'Color is the subject.', 'It is a well-organized plan.'], pass: ['The colour is red.', 'It is in the Help Center.', 'Set the `color` property.', 'It uses rust-analyzer.', 'She said "the color is red".'] },
  'spelling-unknown': { fail: ['This is a mispeled word.'], pass: ['This is a misspelled word.', 'Install it with pnpm and `mispeled`.', 'Read [the page](https://example.com/mispeled).'] },
  'unmatched-bracket': { fail: ['It (was open.', 'It was) closed.'], pass: ['It (was) closed.', 'Pick options a) and b) as you like.', 'It went well :)'] },
  'unmatched-quote': { fail: ['He said "hello.'], pass: ['He said "hello".'] },
};

/* For every ban-list entry, bodies that break it and nearby bodies that do not. */
const banCases: Readonly<Record<string, Case>> = {
  'delve': { fail: ['We delve into it.', 'Delving into the code helped.'], pass: ['We look at it.'] },
  'dive-into': { fail: ['We dive into it.', 'This is a deep dive.'], pass: ['We look at it and dive in the sea.'] },
  'em-dash': { fail: [`It works ${emDash} mostly.`], pass: ['It works, mostly.', `It ran from 2019${enDash}2020.`] },
  'fast-paced': { fail: ["In today's fast-paced world, tools change."], pass: ['Tools change.'] },
  'game-changer': { fail: ['It is a game-changer.', 'It was game changing.'], pass: ['It changed the game plan.'] },
  'hedging-opener': { fail: ['Arguably, it works.', 'It could be said that it works.'], pass: ['It works, arguably.'] },
  'important-to-note': { fail: ["It's important to note that it works.", 'It is crucial to remember the cost.'], pass: ['Note that it works.'] },
  'in-conclusion': { fail: ['In conclusion, it works.', 'In summary, it works.'], pass: ['The conclusion is that it works.'] },
  'intensifier': { fail: ['It is very fast.', 'It is incredibly slow.', 'It is extremely large.'], pass: ['It is fast.', 'It is the very thing.'] },
  'landscape': { fail: ['The evolving landscape of tools.', 'A landscape of sandboxes.'], pass: ['A landscape photograph of hills.'] },
  'leverage': { fail: ['We leverage the cache.', 'It leverages the cache.'], pass: ['We use the cache.', 'The leverage of the lever.'] },
  'navigate-complexities': { fail: ['We navigate the complexities of builds.'], pass: ['We navigate the site.'] },
  'not-just-but': { fail: ['It is not just fast, but cheap.'], pass: ['It is fast and cheap.', 'It is not just the cost.'] },
  'not-only-but-also': { fail: ['It is not only fast but also cheap.'], pass: ['It is the only fast one, but it is dear.'] },
  'realm': { fail: ['It is in the realm of tools.'], pass: ['It is in the field of tools.'] },
  'rhetorical-heading': { fail: ['## Why does it work?\n\nIt works.'], pass: ['## Why it works\n\nIt works.', 'Does it work? It does.'] },
  'robust': { fail: ['It is a robust tool.'], pass: ['It survives a restart.'] },
  'seamless': { fail: ['It is seamless.', 'It works seamlessly.'], pass: ['It needs no extra step.'] },
  'spaced-double-hyphen': { fail: [`It works ${doubleHyphen} mostly.`], pass: ['It works, mostly.', `Pass \`${doubleHyphen}force\` to it.`] },
  'spaced-en-dash': { fail: [`It works ${enDash} mostly.`], pass: [`It ran from 2019${enDash}2020.`] },
  'tapestry': { fail: ['A rich tapestry of tools.'], pass: ['A rich set of tools.'] },
  'unlock': { fail: ['It will unlock the potential of tools.'], pass: ['It will unlock the door.'] },
  'worth-noting': { fail: ['It is worth noting that it works.'], pass: ['It works.'] },
};

describe('a clean document', () => {
  it('breaks no rule', () => {
    expect(ruleIds('The tool reads each file and writes a line.')).toEqual([]);
  });
});

describe('every rule', () => {
  it('has a failing and a passing case, so no rule goes untested', () => {
    expect(Object.keys(cases).sort()).toEqual(
      rules
        .filter((rule) => rule.category !== 'ai-style')
        .map((rule) => rule.id)
        .sort(),
    );
    expect(Object.keys(banCases).sort()).toEqual(resources.banList.map((entry) => entry.id).sort());
  });

  for (const [rule, { fail, pass }] of [...Object.entries(cases), ...Object.entries(banCases).map(([id, entry]) => [`ai-${id}`, entry] as const)]) {
    it(`${rule} fires on what breaks it and on nothing else`, () => {
      for (const body of fail) {
        expect(ruleIds(body), body).toContain(rule);
        expect(
          ruleIds(body).filter((id) => id !== rule),
          body,
        ).toEqual([]);
      }
      for (const body of pass) {
        expect(ruleIds(body), body).toEqual([]);
      }
    });
  }
});

describe('a finding', () => {
  it('names the line and column of the evidence in the file, and a suggestion', () => {
    const source = document('The colour is fine.\n\nThe color is red.');
    const [finding] = checkDocument(extractProse('posts/2024-05-01-a-test-page.md', source), resources);
    const line = source.slice(0, source.indexOf('The color')).split('\n').length;

    expect(finding).toEqual({ column: 'The '.length + 1, evidence: 'color', line, message: '"color" is the American spelling', rule: 'spelling-american', suggestion: 'write "colour"' });
  });

  it('is reported for the front-matter title and description too', () => {
    const findings = checkDocument(extractProse('posts/2024-05-01-a-test-page.md', '---\ntitle: A color test\ndescription: It is a robust page.\n---\n# A colour test\n'), resources);

    const titleLine = 2;
    const descriptionLine = 3;

    expect(findings.map((found) => [found.rule, found.line])).toEqual([
      ['spelling-american', titleLine],
      ['ai-robust', descriptionLine],
    ]);
  });
});

describe('the readability measures', () => {
  it('read a be-verb and a participle as passive, regular or irregular, with an adverb between', () => {
    expect(isPassive('The file was written.', resources.participles)).toBe(true);
    expect(isPassive('The file is quickly parsed.', resources.participles)).toBe(true);
    expect(isPassive('The tool wrote the file.', resources.participles)).toBe(false);
    expect(isPassive('The light is red.', resources.participles)).toBe(false);
  });

  it('grade text by Coleman-Liau, longer words grading higher', () => {
    const simple = colemanLiau(['The cat sat on the mat.']) ?? Number.POSITIVE_INFINITY;
    const hard = colemanLiau(['Comprehensive documentation necessitates extraordinary organisational responsibility.']) ?? 0;

    expect(simple).toBeLessThan(maxReadingGrade);
    expect(hard).toBeGreaterThan(maxReadingGrade);
    expect(colemanLiau([])).toBeUndefined();
  });
});

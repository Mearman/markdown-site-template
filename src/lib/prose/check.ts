/* Deterministic prose checks for posts, pages, topics and the README: spelling against British English, grammar where a fixed pattern decides it, readability by named-threshold metrics, and a ban list of AI-style writing. Every rule is a pure function of the extracted text and the committed word lists, with no network and no model, and every finding names the rule, the evidence and what to change. The rule table is `rules` below; the README lists the same rules with their sources. */

import type { BanEntry } from './ban-list';
import type { ProseDocument, Segment } from './extract';
import { placeholder } from './extract';
import { abbreviations, sentences, tokenise, wordCount } from './text';
import type { Token } from './text';

/** A broken rule at a place in a file. */
export interface Finding {
  readonly rule: string;
  readonly line: number;
  readonly column: number;
  /** The evidence and the rule, in one sentence. */
  readonly message: string;
  /** What to change. */
  readonly suggestion: string;
  /** What the baseline keys the finding by: the word or phrase that broke the rule, lower-cased, or the opening words of a sentence or paragraph; empty for a whole-document metric. Unlike a line number it survives edits elsewhere in the file. */
  readonly evidence: string;
}

/** The article exceptions: whole words, and stems (written with a trailing `*` in the list) that cover every word starting with them, each with the article it takes. */
export interface ArticleExceptions {
  readonly words: ReadonlyMap<string, 'a' | 'an'>;
  readonly stems: ReadonlyMap<string, 'a' | 'an'>;
}

/** The committed word lists and the dictionary the rules read. */
export interface Resources {
  /** Whether the en-GB dictionary or the allowlist accepts a word. */
  readonly isKnown: (word: string) => boolean;
  /** Whether the allowlist lists a token exactly as written, which exempts a name such as `rust-analyzer` from the Americanism rule too. */
  readonly isAllowlisted: (token: string) => boolean;
  /** American spelling, lower-case, to its British form. */
  readonly americanisms: ReadonlyMap<string, string>;
  readonly banList: readonly BanEntry[];
  /** Words and stems, lower-case, that take the article their first letter does not suggest (`an hour`, `a user`, `a README`). */
  readonly articleExceptions: ArticleExceptions;
  /** Irregular past participles, lower-case. */
  readonly participles: ReadonlySet<string>;
}

/* Readability thresholds. Sources:
   - GOV.UK, writing to GOV.UK standards, clear language: "Try to split up sentences that are over 25 words long" and "Use the active voice rather than the passive voice". https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/clear-language/ (snapshot https://web.archive.org/web/20261204045351/https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/clear-language/)
   - Coleman, M. and Liau, T. L. (1975), "A computer readability formula designed for machine scoring", Journal of Applied Psychology 60(2), 283-284, https://doi.org/10.1037/h0076540 (record snapshot https://web.archive.org/web/20261205201600/https://psycnet.apa.org/doi/10.1037/h0076540); the formula as given by Wikipedia, Coleman-Liau index, https://en.wikipedia.org/wiki/Coleman%E2%80%93Liau_index (snapshot https://web.archive.org/web/20261125201329/https://en.wikipedia.org/wiki/Coleman%E2%80%93Liau_index): CLI = 0.0588 L - 0.296 S - 15.8, with L the letters and S the sentences per 100 words. It counts letters rather than syllables, so it needs no syllable counter and has no counting error beyond the tokeniser's.
   The ceilings are set from this corpus's own distribution (see the README): each is above what nearly all existing writing does, so it fails an outlier and not the house style. */

/** GOV.UK's 25-word guidance: a sentence longer than this is long. */
export const softSentenceWords = 25;

/** A sentence longer than this is a finding wherever it is: over twice the soft limit, it is past the point where any guidance treats it as readable. */
export const hardSentenceWords = 60;

/** A document fails when more than this share of its sentences are over the soft limit, so one long sentence in a long technical document does not fail it. */
export const maxLongSentenceShare = 0.3;

/** The fewest sentences a document needs before its shares and its reading grade are judged; below this one sentence is the whole sample. */
export const minSentencesForMetrics = 10;

/** A paragraph longer than this many words is a finding: paragraphs are single lines in this repository, so their length is counted in words. */
export const maxParagraphWords = 150;

/** A document fails when more than this share of its sentences hold a passive construction. */
export const maxPassiveShare = 0.25;

/** The highest Coleman-Liau grade a document may reach. */
export const maxReadingGrade = 12;

const colemanLiauLetters = 0.0588;
const colemanLiauSentences = 0.296;
const colemanLiauConstant = 15.8;
const perHundred = 100;

/** How many opening words of a sentence or paragraph identify it in the baseline. */
export const evidenceWords = 6;

/* The places in a segment the rules report, and the shared helpers. */

function at(segment: Segment, index: number): { readonly line: number; readonly column: number } {
  const clamped = Math.min(Math.max(index, 0), segment.text.length - 1);

  return { column: segment.columns[clamped] ?? 1, line: segment.lines[clamped] ?? 1 };
}

function isQuoted(segment: Segment, start: number, end: number): boolean {
  for (let index = start; index < end; index += 1) {
    if (segment.quoted[index] === true) {
      return true;
    }
  }

  return false;
}

function opening(text: string): string {
  return tokenise(text)
    .filter((token) => token.shape !== 'placeholder')
    .slice(0, evidenceWords)
    .map((token) => token.text.toLowerCase())
    .join(' ');
}

function finding(segment: Segment, index: number, rule: string, details: Pick<Finding, 'evidence' | 'message' | 'suggestion'>): Finding {
  return { ...at(segment, index), ...details, rule };
}

function documentFinding(document: ProseDocument, rule: string, message: string, suggestion: string): Finding {
  const [first] = document.segments;

  return { column: first === undefined ? 1 : at(first, 0).column, evidence: '', line: first === undefined ? 1 : at(first, 0).line, message, rule, suggestion };
}

function bareWord(token: Token): string {
  return token.text.replace(/['\u2019]s$/u, '');
}

/** The words of a segment, outside quotations. */
function wordTokens(segment: Segment): readonly Token[] {
  return tokenise(segment.text).filter((token) => !isQuoted(segment, token.start, token.end));
}

/* Spelling. */

const capitalised = /^\p{Lu}/u;

function capitalise(word: string): string {
  return `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`;
}

function americanismIn(word: string, resources: Resources): string | undefined {
  const british = resources.americanisms.get(word.toLowerCase());
  if (british === undefined) {
    return undefined;
  }

  /* Keep the writer's capitalisation: a capital first letter stays one. */
  return capitalised.test(word) ? capitalise(british) : british;
}

function checkAmericanSpelling(document: ProseDocument, resources: Resources): readonly Finding[] {
  return document.segments.flatMap((segment) => {
    const starts = new Set(sentences(segment.text).map((sentence) => sentence.start));

    return wordTokens(segment).flatMap((token) => {
      if ((token.shape !== 'word' && token.shape !== 'compound') || resources.isAllowlisted(bareWord(token))) {
        return [];
      }
      let offset = 0;

      return token.text.split('-').flatMap((part) => {
        const start = token.start + offset;
        offset += part.length + 1;
        const word = part.replace(/['\u2019]s$/u, '');
        /* A capital away from the start of a sentence marks a name ("Help Center", "the Virtualization framework"), which keeps its own spelling; titles and headings are in sentence case here, so the same holds in them. */
        if (capitalised.test(word) && start !== 0 && !starts.has(start)) {
          return [];
        }
        const british = americanismIn(word, resources);

        return british === undefined ? [] : [finding(segment, start, 'spelling-american', { evidence: word.toLowerCase(), message: `"${word}" is the American spelling`, suggestion: `write "${british}"` })];
      });
    });
  });
}

function checkUnknownSpelling(document: ProseDocument, resources: Resources): readonly Finding[] {
  return document.segments.flatMap((segment) =>
    wordTokens(segment).flatMap((token) => {
      if (token.shape !== 'word') {
        return [];
      }
      const word = bareWord(token);
      if (resources.americanisms.has(word.toLowerCase()) || resources.isKnown(word)) {
        return [];
      }

      return [finding(segment, token.start, 'spelling-unknown', { evidence: word, message: `"${word}" is not in the British English dictionary or data/prose/allowlist.txt`, suggestion: 'correct the spelling, or add the word to data/prose/allowlist.txt if it is a name or a term' })];
    }),
  );
}

/* Grammar. */

function checkRepeatedWord(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) =>
    sentences(segment.text).flatMap((sentence) => {
      const tokens = tokenise(sentence.text);

      return tokens.flatMap((token, index) => {
        const previous = tokens[index - 1];
        if (previous === undefined || token.shape !== 'word' || previous.shape !== 'word' || token.text.toLowerCase() !== previous.text.toLowerCase()) {
          return [];
        }
        /* A lower-case word then the same word capitalised is a word then a name or a cited title ("the one in In the Land of ..."). */
        if (!capitalised.test(previous.text) && capitalised.test(token.text)) {
          return [];
        }
        /* Only white space between them: "that, that" and "had (had)" are deliberate. */
        if (sentence.text.slice(previous.end, token.start).trim() !== '') {
          return [];
        }

        return [finding(segment, sentence.start + token.start, 'repeated-word', { evidence: token.text.toLowerCase(), message: `"${previous.text} ${token.text}" repeats a word`, suggestion: `delete one "${token.text}"` })];
      });
    }),
  );
}

/* The letters whose names start with a vowel sound, so an acronym spelled out from one takes "an": an FBI agent, an MIT course. */
const vowelSoundLetters = new Set(['a', 'e', 'f', 'h', 'i', 'l', 'm', 'n', 'o', 'r', 's', 'x']);
const vowels = new Set(['a', 'e', 'i', 'o', 'u']);

function articleFor(token: Token, resources: Resources): 'a' | 'an' | undefined {
  const word = token.text.split('-')[0] ?? token.text;
  const lower = word.toLowerCase().replace(/['\u2019]s$/u, '');
  const listed = resources.articleExceptions.words.get(lower);
  if (listed !== undefined) {
    return listed;
  }
  /* An acronym, or a single capital as in "M-byte", is read letter by letter unless listed whole above. */
  if (token.shape === 'acronym' || /^\p{Lu}$/u.test(word)) {
    return vowelSoundLetters.has(lower[0] ?? '') ? 'an' : 'a';
  }
  if (token.shape !== 'word' && token.shape !== 'compound') {
    return undefined;
  }
  for (const [stem, article] of resources.articleExceptions.stems) {
    if (lower.startsWith(stem)) {
      return article;
    }
  }

  return vowels.has(lower[0] ?? '') ? 'an' : 'a';
}

function checkArticle(document: ProseDocument, resources: Resources): readonly Finding[] {
  return document.segments.flatMap((segment) => {
    const tokens = tokenise(segment.text);

    const starts = new Set(sentences(segment.text).map((sentence) => sentence.start));

    return tokens.flatMap((token, index) => {
      const next = tokens[index + 1];
      const article = token.text.toLowerCase();
      /* A capital "A" away from the start of a sentence is the letter ("plan A is cheaper"), not the article. */
      if (token.text === 'A' && token.start !== 0 && !starts.has(token.start)) {
        return [];
      }
      if (next === undefined || (article !== 'a' && article !== 'an') || segment.text.slice(token.end, next.start) !== ' ' || isQuoted(segment, token.start, next.end)) {
        return [];
      }
      const wanted = articleFor(next, resources);
      if (wanted === undefined || wanted === article) {
        return [];
      }
      const written = `${token.text} ${next.text}`;

      return [finding(segment, token.start, 'a-an', { evidence: `${article} ${next.text.toLowerCase()}`, message: `"${written}" takes "${wanted}"`, suggestion: `write "${capitalised.test(token.text) ? capitalise(wanted) : wanted} ${next.text}"` })];
    });
  });
}

const doubledPunctuation = /(?<!\.)(?:,{2,}|;{2,}|:{2,}|!{2,}|\?{2,}|\.{2}(?!\.)|[,;:][.!?]|(?<!\bet al)\.[,;]|[!?][,;])/gu;

function checkDoubledPunctuation(document: ProseDocument): readonly Finding[] {
  /* A quotation keeps its own punctuation: a cited title ending in "?" followed by the citation's comma is not doubled. */
  return document.segments.flatMap((segment) => [...segment.text.matchAll(doubledPunctuation)].filter((match) => !isQuoted(segment, match.index, match.index + match[0].length)).map((match) => finding(segment, match.index, 'doubled-punctuation', { evidence: match[0], message: `"${match[0]}" doubles the punctuation`, suggestion: 'keep one mark (an ellipsis is three full stops)' })));
}

const spaceBefore = /(?<=\S)[ \t]+(?<mark>[,.;:!?])(?=\s|$)/gu;

function checkSpaceBeforePunctuation(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) =>
    [...segment.text.matchAll(spaceBefore)].flatMap((match) => {
      const mark = match.groups?.mark ?? '';
      /* A mark after an excluded span (a code span, a link) is the span's own business. */
      if (segment.text[match.index - 1] === placeholder) {
        return [];
      }

      return [finding(segment, match.index, 'space-before-punctuation', { evidence: mark, message: `a space comes before "${mark}"`, suggestion: `delete the space before "${mark}"` })];
    }),
  );
}

/* A stop between an all-lower-case word and a capitalised one: "ended.Then" is a run-on, while a dotted name ("System.Text", "Node.js") starts with a capital or ends in lower case. */
const missingSpace = /(?<=(?:^|[^\p{L}.])\p{Ll}{2,})[.!?](?=\p{Lu}\p{Ll})/gu;

function checkMissingSpace(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) =>
    [...segment.text.matchAll(missingSpace)]
      .filter((match) => !isQuoted(segment, match.index, match.index + 1))
      .map((match) =>
        finding(segment, match.index, 'missing-space-after-stop', {
          evidence: segment.text.slice(Math.max(0, match.index - evidenceWords), match.index + evidenceWords).toLowerCase(),
          message: `no space after "${match[0]}" before the next sentence`,
          suggestion: `add a space after "${match[0]}"`,
        }),
      ),
  );
}

/* A full stop, question or exclamation mark after a word of two or more letters, then white space and a lower-case word. */
/** The shortest word a sentence can end on for the lower-case check: a single letter before a full stop is an initial. */
const minWordBeforeStop = 2;
const lowerStart = /(?<before>[\p{L}.]*\p{L})(?<mark>[.!?])\s+(?=\p{Ll})/gu;

function checkSentenceStart(document: ProseDocument, resources: Resources): readonly Finding[] {
  return document.segments.flatMap((segment) => {
    const tokens = tokenise(segment.text);

    return [...segment.text.matchAll(lowerStart)].flatMap((match) => {
      const before = match.groups?.before ?? '';
      const start = match.index + match[0].length;
      const next = tokens.find((token) => token.start === start);
      /* An abbreviation ("e.g. this") does not end a sentence, a name with an inner capital ("iOS") is an identifier, and a lower-case name the allowlist holds ("mrustc", "pnpm") keeps its case. */
      if (abbreviations.has(before.toLowerCase()) || before.length < minWordBeforeStop || next?.shape !== 'word' || resources.isAllowlisted(next.text) || isQuoted(segment, match.index, start)) {
        return [];
      }

      return [finding(segment, start, 'sentence-lowercase-start', { evidence: next.text, message: `the sentence starts with a lower-case "${next.text}"`, suggestion: 'start the sentence with a capital, or join it to the one before' })];
    });
  });
}

const closers: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };
const enumerator = /(?:^|\s)(?:\p{L}|\d{1,2}|[ivx]{1,4})\)/gu;
const smiley = /[:;]-?[()]/gu;

function checkBrackets(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) => {
    /* "a)", "2)" and "iv)" enumerate, and ":)" is a smiley; neither opens nor closes anything. */
    const text = segment.text.replace(enumerator, (match) => match.replace(')', ' ')).replace(smiley, (match) => ' '.repeat(match.length));
    const open: { readonly char: string; readonly index: number }[] = [];
    const unmatched: number[] = [];
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index] ?? '';
      if (char === '(' || char === '[' || char === '{') {
        open.push({ char, index });
      } else if (char in closers) {
        if (open.at(-1)?.char === closers[char]) {
          open.pop();
        } else {
          unmatched.push(index);
        }
      }
    }
    unmatched.push(...open.map((entry) => entry.index));

    return unmatched.sort((a, b) => a - b).map((index) => finding(segment, index, 'unmatched-bracket', { evidence: segment.text[index] ?? '', message: `"${segment.text[index] ?? ''}" has no partner in its paragraph`, suggestion: 'close the bracket, or delete the stray one' }));
  });
}

function checkQuotes(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) => {
    const straight = [...segment.text.matchAll(/"/gu)].map((match) => match.index);
    const curlyOpen = [...segment.text.matchAll(/\u201C/gu)].length;
    const curlyClose = [...segment.text.matchAll(/\u201D/gu)].length;
    if (straight.length % 2 === 1) {
      return [finding(segment, straight.at(-1) ?? 0, 'unmatched-quote', { evidence: '"', message: 'a double quotation mark has no partner in its paragraph', suggestion: 'close the quotation, or delete the stray mark' })];
    }
    if (curlyOpen !== curlyClose) {
      return [finding(segment, 0, 'unmatched-quote', { evidence: '\u201C\u201D', message: 'the curly double quotation marks in this paragraph do not pair up', suggestion: 'close the quotation, or delete the stray mark' })];
    }

    return [];
  });
}

const curly = /[\u2018\u2019\u201C\u201D]/gu;

function checkCurlyQuotes(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) => [...segment.text.matchAll(curly)].map((match) => finding(segment, match.index, 'curly-quote', { evidence: match[0], message: `"${match[0]}" is a curly quotation mark or apostrophe`, suggestion: `write the straight "${match[0] === '\u2018' || match[0] === '\u2019' ? "'" : '"'}" that the rest of the site uses and a reader can copy` })));
}

/** Word pairs a fixed pattern decides: each pattern matches only text that is wrong whatever the sentence around it. */
export const confusions: readonly { readonly pattern: RegExp; readonly wrong: string; readonly right: string }[] = [
  { pattern: /\bit['\u2019]s own\b/giu, right: 'its own', wrong: "it's own" },
  { pattern: /\b(?:could|should|would|must|might) of\b/giu, right: 'could have, should have, would have', wrong: 'modal + of' },
  { pattern: /\b(?:more|less|fewer|better|worse|rather|greater|larger|smaller|higher|lower|faster|slower) then\b/giu, right: 'than', wrong: 'comparative + then' },
  { pattern: /\btheir (?:is|are|was|were)\b/giu, right: 'there', wrong: 'their + be' },
  { pattern: /\b(?:there|they['\u2019]re) own\b/giu, right: 'their own', wrong: 'there own' },
];

function checkConfusions(document: ProseDocument): readonly Finding[] {
  return document.segments.flatMap((segment) =>
    confusions.flatMap(({ pattern, right }) =>
      [...segment.text.matchAll(pattern)].flatMap((match) => (isQuoted(segment, match.index, match.index + match[0].length) ? [] : [finding(segment, match.index, 'confused-word', { evidence: match[0].toLowerCase(), message: `"${match[0]}" is the wrong word`, suggestion: `write "${right}"` })])),
    ),
  );
}

/* AI-style writing. */

function checkBanList(document: ProseDocument, resources: Resources): readonly Finding[] {
  return resources.banList.flatMap((entry) => {
    const pattern = new RegExp(entry.pattern, entry.caseSensitive === true ? 'gu' : 'giu');

    return document.segments.flatMap((segment) => {
      if (entry.scope === 'heading' && segment.kind !== 'heading') {
        return [];
      }
      const starts = new Set(sentences(segment.text).map((sentence) => sentence.start));

      return [...segment.text.matchAll(pattern)].flatMap((match) => {
        if (isQuoted(segment, match.index, match.index + match[0].length) || (entry.scope === 'opening' && !starts.has(match.index))) {
          return [];
        }

        return [finding(segment, match.index, `ai-${entry.id}`, { evidence: match[0].toLowerCase().trim(), message: `"${match[0].trim()}" ${entry.reason}`, suggestion: entry.suggestion })];
      });
    });
  });
}

/* Readability. */

function proseSentences(document: ProseDocument): readonly { readonly segment: Segment; readonly start: number; readonly text: string; readonly words: number }[] {
  return document.segments
    .filter((segment) => segment.kind === 'paragraph')
    .flatMap((segment) => sentences(segment.text).map((sentence) => ({ segment, start: sentence.start, text: sentence.text, words: wordCount(sentence.text) })));
}

function checkSentenceLength(document: ProseDocument): readonly Finding[] {
  return proseSentences(document)
    .filter((sentence) => sentence.words > hardSentenceWords)
    .map((sentence) => finding(sentence.segment, sentence.start, 'sentence-length', { evidence: opening(sentence.text), message: `a sentence of ${String(sentence.words)} words is over the ${String(hardSentenceWords)}-word ceiling`, suggestion: `split it; aim for ${String(softSentenceWords)} words or fewer` }));
}

function checkLongSentenceShare(document: ProseDocument): readonly Finding[] {
  const all = proseSentences(document);
  const long = all.filter((sentence) => sentence.words > softSentenceWords).length;
  if (all.length < minSentencesForMetrics || long / all.length <= maxLongSentenceShare) {
    return [];
  }

  return [documentFinding(document, 'long-sentence-share', `${String(long)} of ${String(all.length)} sentences are over ${String(softSentenceWords)} words, more than ${String(maxLongSentenceShare * perHundred)}%`, 'split the longest sentences')];
}

function checkParagraphLength(document: ProseDocument): readonly Finding[] {
  return document.segments
    .filter((segment) => segment.kind === 'paragraph')
    .flatMap((segment) => {
      const words = wordCount(segment.text);

      return words > maxParagraphWords ? [finding(segment, 0, 'paragraph-length', { evidence: opening(segment.text), message: `a paragraph of ${String(words)} words is over the ${String(maxParagraphWords)}-word limit`, suggestion: 'split it where the subject changes' })] : [];
    });
}

const beVerbs = new Set(['am', 'are', 'be', 'been', 'being', 'is', 'was', 'were']);
const notParticiples = new Set(['bed', 'feed', 'need', 'red', 'seed', 'shed', 'speed', 'embed', 'breed', 'greed', 'heed', 'proceed', 'succeed', 'exceed', 'indeed', 'hundred', 'sacred', 'naked', 'wicked', 'kindred']);

/**
 * Whether a sentence holds a passive construction: a form of "be", then at most one adverb ending in "-ly", then a past participle (a word ending in "-ed" that is not in `notParticiples`, or one in the irregular list). Adjectives that look like participles ("is interested") count too, which overstates the share by the same amount in every document.
 * @param text - A sentence.
 * @param participles - The irregular past participles.
 * @returns Whether it is passive.
 */
export function isPassive(text: string, participles: ReadonlySet<string>): boolean {
  const words = tokenise(text).map((token) => token.text.toLowerCase());

  return words.some((word, index) => {
    if (!beVerbs.has(word)) {
      return false;
    }
    const next = words[index + 1];
    const candidate = next?.endsWith('ly') === true ? words[index + 2] : next;

    return candidate !== undefined && ((candidate.endsWith('ed') && candidate.length > 'ed'.length + 1 && !notParticiples.has(candidate)) || participles.has(candidate));
  });
}

function checkPassiveShare(document: ProseDocument, resources: Resources): readonly Finding[] {
  const all = proseSentences(document);
  const passive = all.filter((sentence) => isPassive(sentence.text, resources.participles)).length;
  if (all.length < minSentencesForMetrics || passive / all.length <= maxPassiveShare) {
    return [];
  }

  return [documentFinding(document, 'passive-share', `${String(passive)} of ${String(all.length)} sentences are passive, more than ${String(maxPassiveShare * perHundred)}%`, 'name who does what in the passive sentences')];
}

/**
 * The Coleman-Liau grade of a set of sentences.
 * @param texts - The sentences.
 * @returns The grade, or undefined when there are no words.
 */
export function colemanLiau(texts: readonly string[]): number | undefined {
  const tokens = texts.flatMap((text) => tokenise(text).filter((token) => token.shape !== 'placeholder'));
  if (tokens.length === 0) {
    return undefined;
  }
  const letters = tokens.reduce((sum, token) => sum + [...token.text.matchAll(/\p{L}/gu)].length, 0);
  const lettersPerHundred = (letters / tokens.length) * perHundred;
  const sentencesPerHundred = (texts.length / tokens.length) * perHundred;

  return colemanLiauLetters * lettersPerHundred - colemanLiauSentences * sentencesPerHundred - colemanLiauConstant;
}

function checkReadingGrade(document: ProseDocument): readonly Finding[] {
  const all = proseSentences(document);
  const grade = colemanLiau(all.map((sentence) => sentence.text));
  if (all.length < minSentencesForMetrics || grade === undefined || grade <= maxReadingGrade) {
    return [];
  }

  return [documentFinding(document, 'reading-grade', `the Coleman-Liau grade is ${grade.toFixed(1)}, over ${String(maxReadingGrade)}`, 'use shorter words and sentences')];
}

export type RuleCategory = 'ai-style' | 'grammar' | 'readability' | 'spelling';

export interface Rule {
  readonly id: string;
  readonly category: RuleCategory;
  readonly summary: string;
  readonly check: (document: ProseDocument, resources: Resources) => readonly Finding[];
}

/** Every rule but the ban-list entries, which take their ids from `data/prose/ai-style.json`. */
export const rules: readonly Rule[] = [
  { category: 'spelling', check: checkAmericanSpelling, id: 'spelling-american', summary: 'an American spelling from data/prose/americanisms.txt, with its British form' },
  { category: 'spelling', check: checkUnknownSpelling, id: 'spelling-unknown', summary: 'a word neither the en-GB dictionary nor data/prose/allowlist.txt accepts' },
  { category: 'grammar', check: checkRepeatedWord, id: 'repeated-word', summary: 'the same word twice in a row within a sentence' },
  { category: 'grammar', check: checkArticle, id: 'a-an', summary: '"a" before a vowel sound or "an" before a consonant sound' },
  { category: 'grammar', check: checkDoubledPunctuation, id: 'doubled-punctuation', summary: 'two marks where one belongs, such as ",," or ",."' },
  { category: 'grammar', check: checkSpaceBeforePunctuation, id: 'space-before-punctuation', summary: 'a space before a comma, full stop, colon, semicolon, question or exclamation mark' },
  { category: 'grammar', check: checkMissingSpace, id: 'missing-space-after-stop', summary: 'a sentence run into the next with no space' },
  { category: 'grammar', check: checkSentenceStart, id: 'sentence-lowercase-start', summary: 'a sentence that starts with a lower-case word' },
  { category: 'grammar', check: checkBrackets, id: 'unmatched-bracket', summary: 'a bracket with no partner in its paragraph' },
  { category: 'grammar', check: checkQuotes, id: 'unmatched-quote', summary: 'a double quotation mark with no partner in its paragraph' },
  { category: 'grammar', check: checkCurlyQuotes, id: 'curly-quote', summary: 'a curly quotation mark or apostrophe where the site uses straight ones' },
  { category: 'grammar', check: checkConfusions, id: 'confused-word', summary: 'a word pair a fixed pattern decides, such as "it\'s own" or "more then"' },
  { category: 'readability', check: checkSentenceLength, id: 'sentence-length', summary: `a sentence over ${String(hardSentenceWords)} words` },
  { category: 'readability', check: checkLongSentenceShare, id: 'long-sentence-share', summary: `more than ${String(maxLongSentenceShare * perHundred)}% of a document's sentences over ${String(softSentenceWords)} words` },
  { category: 'readability', check: checkParagraphLength, id: 'paragraph-length', summary: `a paragraph over ${String(maxParagraphWords)} words` },
  { category: 'readability', check: checkPassiveShare, id: 'passive-share', summary: `more than ${String(maxPassiveShare * perHundred)}% of a document's sentences passive` },
  { category: 'readability', check: checkReadingGrade, id: 'reading-grade', summary: `a document whose Coleman-Liau grade is over ${String(maxReadingGrade)}` },
  { category: 'ai-style', check: checkBanList, id: 'ai-*', summary: 'an entry of the AI-style ban list in data/prose/ai-style.json' },
];

/**
 * Runs every rule over a document.
 * @param document - The extracted prose.
 * @param resources - The dictionary and word lists.
 * @returns Its findings, ordered by line, column and rule.
 */
export function checkDocument(document: ProseDocument, resources: Resources): readonly Finding[] {
  return rules
    .flatMap((rule) => rule.check(document, resources))
    .sort((a, b) => a.line - b.line || a.column - b.column || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0) || (a.evidence < b.evidence ? -1 : a.evidence > b.evidence ? 1 : 0));
}

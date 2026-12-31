/* Deterministic slug and title checks for posts and pages, and a subtitle check for every page with a description, topics and repository notes included. Every rule is a pure function of the text with a named threshold, and every violation names the rule, the evidence and what to change.

   Sources (each fetched and read before a rule was based on it):
   - Google Search Central, URL structure best practices: "use readable words rather than long ID numbers", "use hyphens to separate words", "use words in your audience's language". https://developers.google.com/search/docs/crawling-indexing/url-structure (snapshot https://web.archive.org/web/20261209163410/https://developers.google.com/search/docs/crawling-indexing/url-structure)
   - Google Search Central, influencing title links: "write descriptive and concise text", "avoid vague descriptors like Home", "avoid unnecessarily long or verbose text", titles are "truncated in Google Search results as needed, typically to fit the device width", and "there's no reason to have the same words or phrases appear multiple times". https://developers.google.com/search/docs/appearance/title-link (snapshot https://web.archive.org/web/20261211205543/https://developers.google.com/search/docs/appearance/title-link)
   - Nielsen Norman Group, URL as UI (1999): keep URLs under 78 characters so they do not wrap, prefer all-lower-case URLs and keep them persistent. https://www.nngroup.com/articles/url-as-ui/ (snapshot https://web.archive.org/web/20261127115825/https://www.nngroup.com/articles/url-as-ui/)
   - Nielsen Norman Group, microcontent (2017): "the 40-60 characters that make up the page title" decide the search ranking and the click, and a headline must work out of context. https://www.nngroup.com/articles/microcontent-how-to-write-headlines-page-titles-and-subject-lines/ (snapshot https://web.archive.org/web/20261118200037/https://www.nngroup.com/articles/microcontent-how-to-write-headlines-page-titles-and-subject-lines/)
   - Nielsen Norman Group, first 2 words (2009): links fail when they start "with blah-blah" and defer "the information-carrying text to the end". https://www.nngroup.com/articles/first-2-words-a-signal-for-scanning/ (snapshot https://web.archive.org/web/20261215180107/https://www.nngroup.com/articles/first-2-words-a-signal-for-scanning/)
   - Nielsen Norman Group, headings are pick-up lines (2015): "useful headings are specific", "avoid broad and generic headings". https://www.nngroup.com/articles/headings-pickup-lines/ (snapshot https://web.archive.org/web/20261121185414/https://www.nngroup.com/articles/headings-pickup-lines/)
   - This site's own conventions in its README: sentence-case titles, a body that starts with `# ` and the front-matter title, and a pinned title that fits a phone in two lines (src/lib/pinned-title.ts). */

import { maxPinnedTitleLines, phoneWidth } from '../pinned-title';
import { articles, kindWords, negations, vagueOpeners } from './words';
import { contentWords, isStopWord, matchWords, titleHead, writtenWords } from './text';
import { pinnedTitleLines } from './title-lines';
import { unmeasurableCharacters } from '../ubuntu';

export type RuleId =
  | 'description-repeats-title'
  | 'slug-date'
  | 'slug-kind-word'
  | 'slug-length'
  | 'slug-misses-subject'
  | 'slug-not-in-title'
  | 'slug-doubled-word'
  | 'slug-too-short'
  | 'slug-trailing-stop-word'
  | 'title-bare-label'
  | 'title-case'
  | 'title-heading'
  | 'title-head-length'
  | 'title-length'
  | 'title-doubled-word'
  | 'title-shouting'
  | 'title-too-short'
  | 'title-trailing-punctuation'
  | 'title-vague-opener';

/** A broken rule. Every rule is an error that fails the check: a rule whose failures could not each be explained and fixed is not a rule here. */
export interface Violation {
  readonly rule: RuleId;
  /* The evidence and what to change, in one sentence. */
  readonly message: string;
}

/** What the checks read from a post or page. */
export interface Subject {
  /* The absolute URL the page is served at, such as `https://example.com/posts/a-slug/`. */
  readonly address: string;
  /* The markdown body after the front matter. */
  readonly body: string;
  /* The last segment of the URL slug. */
  readonly slug: string;
  readonly title: string;
}

/** NN/g's URL-as-UI limit: a URL longer than this wraps in an email or a document, so it breaks when pasted. */
export const maxAddressLength = 78;

/** Google's title link guidance truncates "to fit the device width" and NN/g counts "the 40-60 characters that make up the page title": the head of a title past this is what a search result cuts. */
export const maxHeadLength = 60;


/** Google's "avoid vague descriptors like Home": one content word names a topic without saying anything specific about it. */
export const minTitleContentWords = 2;

/** One content word in a URL names a topic, not a page about it, so two is the least a descriptive slug carries. */
export const minSlugContentWords = 2;

/** At least this share of the content words in the head of the title must appear in the slug, so the URL and the title name the same subject. */
export const minSubjectCoverage = 0.5;

/** A run of this many title words in the subtitle is a phrase copied from the title, not just the name of its subject. */
export const repeatedRunWords = 4;

/** A title or head of this many words is a phrase of its own; a shorter one is a subject's name, which a subtitle may use. */
export const minRepeatedTitleWords = 3;

/** The shortest word read as a gerund by its `-ing` ending, so `king`, `ring` and `thing` are not. */
const minGerundLength = 6;

/* A calendar month or day inside a slug: the filename and the archive already date the post. */
const datePattern = /(?:^|-)(?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?:-|$)/u;
/* Sentence and clause punctuation, the dashes and the ellipsis; a question mark and closing brackets or quotes are allowed. */
const trailingPunctuation: ReadonlySet<string> = new Set(['.', ',', ';', ':', '!', '-', '\u2013', '\u2014', '\u2026']);
const capitalised = /^\p{Lu}\p{Ll}+$/u;
const lowerWord = /^\p{Ll}+$/u;
const allCaps = /^\p{Lu}{2,}$/u;

/* A word written twice in a row, the slip that "the the" is. A word repeated further apart is left alone: "peer-to-peer", "claim by claim" and a sentence that returns to its subject all repeat on purpose. */
function doubled(words: readonly string[]): readonly string[] {
  return [...new Set(words.filter((word, index) => index > 0 && word === words[index - 1]))];
}

function quoteList(words: readonly string[]): string {
  return words.map((word) => `"${word}"`).join(', ');
}

/**
 * The slug violations of a post or page.
 * @param subject - The page's slug, title and address.
 * @returns Every violation, in rule order.
 */
export function checkSlug(subject: Subject): readonly Violation[] {
  const found: Violation[] = [];
  const words = subject.slug.split('-').filter((word) => word !== '');
  const content = words.filter((word) => !isStopWord(word));
  if (subject.address.length > maxAddressLength) {
    found.push({ message: `the address is ${String(subject.address.length)} characters, over the ${String(maxAddressLength)} that fit on one line without wrapping; shorten the slug by ${String(subject.address.length - maxAddressLength)} or more`, rule: 'slug-length' });
  }
  if (content.length < minSlugContentWords) {
    found.push({ message: `the slug has ${String(content.length)} content word(s); name the subject in at least ${String(minSlugContentWords)}`, rule: 'slug-too-short' });
  }
  const last = words.at(-1);
  if (last !== undefined && isStopWord(last)) {
    found.push({ message: `the slug ends in the function word "${last}", so it reads as cut off; end it on a content word`, rule: 'slug-trailing-stop-word' });
  }
  const twice = doubled(words);
  if (twice.length > 0) {
    found.push({ message: `the slug has ${quoteList(twice)} twice in a row; remove the repeat`, rule: 'slug-doubled-word' });
  }
  const kinds = words.filter((word) => kindWords.has(word));
  if (kinds.length > 0) {
    found.push({ message: `the slug names the kind or state of the page (${quoteList(kinds)}) rather than its subject; remove it`, rule: 'slug-kind-word' });
  }
  if (datePattern.test(subject.slug)) {
    found.push({ message: 'the slug carries a date, which the filename and the archive already give; remove it', rule: 'slug-date' });
  }
  const titleWords = new Set(matchWords(subject.title));
  const foreign = content.filter((word) => !titleWords.has(word));
  if (foreign.length > 0) {
    found.push({ message: `the slug says ${quoteList(foreign)}, which the title does not; build the slug from the title's own words`, rule: 'slug-not-in-title' });
  }
  const subjectWords = [...new Set(contentWords(titleHead(subject.title)))];
  const covered = subjectWords.filter((word) => content.includes(word));
  if (subjectWords.length > 0 && covered.length / subjectWords.length < minSubjectCoverage) {
    const missing = subjectWords.filter((word) => !content.includes(word));
    found.push({ message: `the slug carries ${String(covered.length)} of the ${String(subjectWords.length)} content words in the head of the title, under the ${String(minSubjectCoverage)} share that keeps them about the same subject; add some of ${quoteList(missing)}`, rule: 'slug-misses-subject' });
  }

  return found;
}

/**
 * The first line of a body that is not blank.
 * @param body - Markdown.
 * @returns The line, or `undefined` for a blank body.
 */
function firstLine(body: string): string | undefined {
  return body.split(/\r?\n/u).find((line) => line.trim() !== '');
}

/**
 * The title violations of a post or page.
 * @param subject - The page's title and body.
 * @returns Every violation, in rule order.
 */
export function checkTitle(subject: Subject): readonly Violation[] {
  const found: Violation[] = [];
  const { title } = subject;
  const head = titleHead(title);
  const words = writtenWords(title);
  const lower = matchWords(title);
  const content = contentWords(title);
  const line = firstLine(subject.body);
  if (line !== `# ${title}`) {
    found.push({ message: `the body must start with the heading "# ${title}", the same title as the front matter, so the file has a heading on github.com; it starts with ${line === undefined ? 'nothing' : `"${line}"`}`, rule: 'title-heading' });
  }
  if (head.length > maxHeadLength) {
    found.push({ message: `the head of the title ("${head}") is ${String(head.length)} characters, so a search result cuts it after ${String(maxHeadLength)}; put the subject in the first ${String(maxHeadLength)} characters and move the rest after a colon or into the description`, rule: 'title-head-length' });
  }
  const unmeasurable = unmeasurableCharacters(title);
  if (unmeasurable.length > 0) {
    found.push({ message: `the title holds ${unmeasurable.map((character) => `"${character}"`).join(', ')}, which the site's typeface lacks, so its width in the pinned title on a phone cannot be checked; use characters the typeface has`, rule: 'title-length' });
  } else {
    const lines = pinnedTitleLines(title);
    if (lines > maxPinnedTitleLines) {
      found.push({ message: `the title wraps to ${String(lines)} lines in the pinned title on a ${String(phoneWidth)} px wide phone, over ${String(maxPinnedTitleLines)}; keep the claim and move the detail into the description, which the page shows as the subtitle`, rule: 'title-length' });
    }
  }
  if (content.length < minTitleContentWords) {
    found.push({ message: `the title has ${String(content.length)} content word(s), which names a topic without saying anything about it; state what the page shows`, rule: 'title-too-short' });
  }
  const opener = vagueOpeners.find((phrase) => phrase.every((word, index) => lower[index] === word));
  if (opener !== undefined) {
    found.push({ message: `the title opens with "${opener.join(' ')}", which defers the subject; start with the subject itself`, rule: 'title-vague-opener' });
  }
  const linking = lower.some((word) => isStopWord(word) && !articles.has(word));
  const gerund = lower.some((word) => word.length >= minGerundLength && word.endsWith('ing'));
  if (!/[:?]/u.test(title) && !/\d/u.test(title) && !linking && !gerund && content.length >= minTitleContentWords) {
    found.push({ message: 'the title is a bare topic label: it has no verb, no linking word and no subtitle, so it names a subject without saying what about it; state the claim or the finding', rule: 'title-bare-label' });
  }
  const plain = words.slice(1).filter((word) => !isStopWord(word) && (capitalised.test(word) || lowerWord.test(word)));
  if (plain.length > 0 && plain.every((word) => capitalised.test(word))) {
    found.push({ message: `every ordinary word after the first is capitalised (${quoteList(plain)}), which is title case; this site writes titles in sentence case, capitalising only the first word and proper nouns`, rule: 'title-case' });
  }
  const lettered = words.filter((word) => /\p{L}/u.test(word));
  const shouted = lettered.filter((word) => allCaps.test(word));
  if (lettered.length > 1 && shouted.length * 2 > lettered.length) {
    found.push({ message: `most of the words are in capitals (${quoteList(shouted)}); write them in sentence case and keep capitals for acronyms`, rule: 'title-shouting' });
  }
  const last = title.trimEnd().slice(-1);
  if (trailingPunctuation.has(last)) {
    found.push({ message: `the title ends in "${last}"; a title is a heading, so end it on a word, or on "?" for a question`, rule: 'title-trailing-punctuation' });
  }
  const twice = doubled(lower);
  if (twice.length > 0) {
    found.push({ message: `the title has ${quoteList(twice)} twice in a row; remove the repeat`, rule: 'title-doubled-word' });
  }

  return found;
}

function holds(words: readonly string[], run: readonly string[]): boolean {
  return ` ${words.join(' ')} `.includes(` ${run.join(' ')} `);
}

/**
 * Whether a subtitle repeats its title: it holds the whole title or its head, copies a run of the title's words, or has no content word the title lacks.
 * @param title - The title.
 * @param description - The front-matter description shown under it.
 * @returns At most one violation.
 */
export function checkDescription(title: string, description: string): readonly Violation[] {
  const heading = matchWords(title);
  const words = matchWords(description);
  const whole = [heading, matchWords(titleHead(title))].find((part) => part.length >= minRepeatedTitleWords && holds(words, part));
  const run = heading.map((_, start) => heading.slice(start, start + repeatedRunWords)).find((part) => part.length === repeatedRunWords && part.filter((word) => !isStopWord(word)).length >= minTitleContentWords && holds(words, part));
  const repeated = whole ?? run;
  const known = new Set(heading);
  if (repeated === undefined && contentWords(description).some((word) => !known.has(word))) {
    return [];
  }
  const evidence = repeated === undefined ? 'says nothing the title does not' : `repeats "${repeated.join(' ')}" from the title`;

  return [{ message: `the description ${evidence}; the page shows it under the title, so write what the title leaves out`, rule: 'description-repeats-title' }];
}

/**
 * Every slug and title violation of a post or page.
 * @param subject - The page's slug, title, address and body.
 * @returns The violations, slug rules first, each in rule order.
 */
export function checkSubject(subject: Subject): readonly Violation[] {
  return [...checkSlug(subject), ...checkTitle(subject)];
}

function withoutTrailingStopWords(words: readonly string[]): readonly string[] {
  let end = words.length;
  while (end > 0 && isStopWord(words[end - 1] ?? '')) {
    end -= 1;
  }

  return words.slice(0, end);
}

function undoubled(words: readonly string[]): readonly string[] {
  return words.filter((word, index) => word !== words[index - 1]);
}

function fitted(words: readonly string[], room: number): readonly string[] | undefined {
  const trimmed = withoutTrailingStopWords(words);

  return trimmed.join('-').length <= room ? trimmed : undefined;
}

/**
 * A slug for a title. It takes the head of the title, or the whole title when the head has too few content words to name the subject, drops a leading article and any word that repeats the word before it (the doubled-word rule), and then keeps the first of these that fits the address: every word, every word but the articles, or the content words and negations alone cut at a word. It never ends on a function word.
 * @param title - The title.
 * @param prefix - The absolute URL before the slug, such as `https://example.com/posts/`; the slug is followed by `/`.
 * @returns The proposed slug, empty when the title has no usable words.
 */
export function proposeSlug(title: string, prefix: string): string {
  const room = maxAddressLength - prefix.length - '/'.length;
  const head = matchWords(titleHead(title));
  const source = head.filter((word) => !isStopWord(word)).length < minSlugContentWords ? matchWords(title) : head;
  const words = articles.has(source[0] ?? '') ? source.slice(1) : source;
  const once = undoubled(words);
  const whole = fitted(once, room) ?? fitted(once.filter((word) => !articles.has(word)), room);
  if (whole !== undefined) {
    return whole.join('-');
  }
  const kept: string[] = [];
  for (const word of undoubled(once.filter((each) => !isStopWord(each) || negations.has(each)))) {
    if ([...kept, word].join('-').length > room) {
      break;
    }
    kept.push(word);
  }

  return withoutTrailingStopWords(kept).join('-');
}

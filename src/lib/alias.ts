/* The two forms of a front-matter alias. Pure, so the model, the page and the tests share one answer. */

import { matchWords } from './quality/text';
import { titleCase } from './title-case';

/**
 * One alias in both of its forms: the kebab-cased slug its redirect is served at, and the title-cased words the search index holds beside it.
 */
export interface AliasForms {
  readonly slug: string;
  readonly title: string;
}

/**
 * Both forms of an alias. The slug is the alias's words as the slug and title checks match them (lower case, accents folded to their base letter, apostrophes dropped, split on everything else that is not an ASCII letter or digit) joined by hyphens, so it is in the slug charset. The title is that slug's words in title case, so it is a function of the slug alone: an alias written in either form gives the same pair, and either form of a pair gives the pair back. Capitals the slug cannot carry are therefore not kept from the written alias; an acronym or brand spelling comes from the table `titleCase` shares with topic names.
 * @param alias - An alias as written in front matter, in any case or form.
 * @returns The slug and title, both empty when the alias has no letters or digits that fold to ASCII.
 */
export function aliasForms(alias: string): AliasForms {
  const words = matchWords(alias);

  return { slug: words.join('-'), title: titleCase(words.join(' ')) };
}

/**
 * The letters and digits of an alias that have no ASCII form once accents are folded away, such as `ß` or `Ø`, which the slug would otherwise drop without a word.
 * @param alias - An alias as written in front matter.
 * @returns Each such character once, in order of first appearance; empty when every letter and digit folds to ASCII.
 */
export function unfoldableCharacters(alias: string): readonly string[] {
  const folded = alias.normalize('NFKD').replaceAll(/\p{M}/gu, '');

  return [...new Set(folded.match(/[^\P{L}a-zA-Z]|[^\P{N}0-9]/gu) ?? [])];
}

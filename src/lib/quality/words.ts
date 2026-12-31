/* The word lists the slug and title checks read. Each is a closed class written out here, so a check gives the same answer on every machine and never depends on a model or a download. */

/** English articles. A slug may drop a leading one without losing meaning. */
export const articles: ReadonlySet<string> = new Set(['a', 'an', 'the']);

/** English prepositions and conjunctions: the words that relate one thing to another, which is what turns a bare topic label into a statement about it. */
export const relational: ReadonlySet<string> = new Set([
  'about', 'above', 'across', 'after', 'against', 'along', 'among', 'and', 'around', 'as', 'at', 'because', 'before', 'behind', 'below', 'beneath', 'beside', 'between', 'beyond', 'but', 'by', 'despite', 'down', 'during', 'except', 'for', 'from', 'if', 'in', 'inside', 'into', 'like', 'near', 'nor', 'of', 'off', 'on', 'onto', 'or', 'out', 'outside', 'over', 'past', 'per', 'since', 'so', 'than', 'that', 'though', 'through', 'throughout', 'till', 'to', 'toward', 'towards', 'under', 'unless', 'until', 'up', 'upon', 'versus', 'via', 'vs', 'when', 'where', 'whereas', 'whether', 'while', 'with', 'within', 'without', 'yet',
]);

/** English pronouns, determiners and auxiliary verbs. With the articles and the relational words they make up the stop words: function words that carry grammar rather than subject. */
const otherFunctionWords: readonly string[] = [
  'all', 'am', 'any', 'are', 'be', 'been', 'being', 'both', 'can', 'could', 'did', 'do', 'does', 'each', 'either', 'every', 'had', 'has', 'have', 'he', 'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'is', 'it', 'its', 'may', 'me', 'might', 'mine', 'must', 'my', 'neither', 'no', 'not', 'our', 'ours', 'shall', 'she', 'should', 'some', 'such', 'their', 'theirs', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'us', 'was', 'we', 'were', 'what', 'which', 'who', 'whom', 'whose', 'why', 'will', 'would', 'you', 'your', 'yours',
];

/** The function words that negate. A slug cut down to its content words keeps them, since dropping one reverses what it says. */
export const negations: ReadonlySet<string> = new Set(['neither', 'no', 'nor', 'not', 'without']);

/** Every English function word the checks know. */
export const stopWords: ReadonlySet<string> = new Set([...articles, ...relational, ...otherFunctionWords]);

/** Words that name the kind of page or its state rather than its subject: the URL already says it is a post, and the date lives in the filename and the archive. */
export const kindWords: ReadonlySet<string> = new Set(['article', 'blog', 'draft', 'post', 'untitled', 'update', 'wip']);

/** Openers that defer the subject behind a generic phrase, written as lower-case word sequences matched at the start of a title. */
export const vagueOpeners: readonly (readonly string[])[] = [
  ['a', 'guide', 'to'],
  ['a', 'look', 'at'],
  ['all', 'about'],
  ['an', 'introduction', 'to'],
  ['everything', 'you', 'need', 'to', 'know'],
  ['getting', 'started', 'with'],
  ['introduction', 'to'],
  ['musings', 'on'],
  ['my', 'thoughts', 'on'],
  ['notes', 'on'],
  ['random', 'thoughts'],
  ['some', 'notes'],
  ['some', 'thoughts'],
  ['thoughts', 'on'],
];

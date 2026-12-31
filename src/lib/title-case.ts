/** Words that stay lower case in a title unless they open or close it. */
const smallWords: ReadonlySet<string> = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'from', 'into', 'on', 'onto', 'or', 'over', 'per', 'the', 'to', 'upon', 'vs', 'via', 'with', 'without']);

/** Acronyms, initialisms and brand spellings, keyed by their lower case form. A word written in this table's spelling anywhere in a title is kept as it is. */
const spellings: Readonly<Record<string, string>> = {
  ai: 'AI',
  api: 'API',
  apis: 'APIs',
  ar: 'AR',
  cd: 'CD',
  ci: 'CI',
  cli: 'CLI',
  cpu: 'CPU',
  css: 'CSS',
  github: 'GitHub',
  gpu: 'GPU',
  html: 'HTML',
  http: 'HTTP',
  ide: 'IDE',
  iot: 'IoT',
  ios: 'iOS',
  javascript: 'JavaScript',
  json: 'JSON',
  llm: 'LLM',
  llms: 'LLMs',
  macos: 'macOS',
  mcp: 'MCP',
  ml: 'ML',
  npm: 'npm',
  openscad: 'OpenSCAD',
  os: 'OS',
  pdf: 'PDF',
  sql: 'SQL',
  typescript: 'TypeScript',
  ui: 'UI',
  url: 'URL',
  ux: 'UX',
  vr: 'VR',
  yaml: 'YAML',
};

/** A number with a unit letter, such as `3d` or `4k`, whose letter is capitalised. */
const digitUnit = /^\d+[a-z]$/;

function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function spell(word: string): string {
  const known = spellings[word];
  if (known !== undefined) {
    return known;
  }

  return digitUnit.test(word) ? word.toUpperCase() : capitalise(word);
}

/**
 * Puts a title or a name derived from a slug into title case: every word starts with a capital except the small words (and, of, the and similar) that are not the first or last word. A word that already has a capital letter in it is kept as written, so `GitHub` and `IoT` survive, and the table of acronyms and brand spellings corrects the lower case forms of the rest, so `ci` becomes `CI` and `3d` becomes `3D`. Applying it to a title that is already in title case changes nothing.
 * @param text - A title, or a slug's words separated by spaces.
 * @returns The title in title case.
 */
export function titleCase(text: string): string {
  const words = text.trim().split(/\s+/).filter((word) => word !== '');

  return words
    .map((word, index) => {
      if (word !== word.toLowerCase()) {
        return word;
      }
      const edge = index === 0 || index === words.length - 1;
      if (!edge && smallWords.has(word)) {
        return word;
      }

      return word.split('-').map(spell).join('-');
    })
    .join(' ');
}

/**
 * The name a topic is shown by: the title it was defined with, or the last part of its slug, in title case.
 * @param path - The topic's slug, which is a `/` separated path when the topic is nested.
 * @param defined - The title a topic definition gives, when there is one.
 * @returns The topic's display name.
 */
export function topicName(path: string, defined?: string): string {
  return titleCase(defined ?? (path.split('/').at(-1) ?? path).replaceAll('-', ' '));
}

/* Every build-time failure is collected as a Problem and thrown together, so one run shows every break. */

export interface Problem {
  readonly file: string;
  readonly kind: string;
  readonly line?: number;
  readonly message: string;
  /* Ways to fix the problem, each a full sentence. */
  readonly suggestions?: readonly string[];
}

export class ContentError extends Error {
  public readonly problems: readonly Problem[];

  public constructor(problems: readonly Problem[]) {
    super(formatProblems(problems));
    this.name = 'ContentError';
    this.problems = problems;
  }
}

/**
 * Renders problems as `file:line kind: message`, each followed by its suggestions on indented lines, sorted so output is stable.
 * @param problems - The problems to render.
 * @returns A multi-line report headed by the count.
 */
export function formatProblems(problems: readonly Problem[]): string {
  const lines = problems
    .map((p) => `${p.file}${p.line === undefined ? '' : `:${String(p.line)}`} ${p.kind}: ${p.message}${(p.suggestions ?? []).map((s) => `\n    ${s}`).join('')}`)
    .sort();

  return `${String(problems.length)} content problem(s)\n${lines.join('\n')}`;
}

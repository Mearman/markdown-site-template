import { describe, expect, it } from 'vitest';

import { commandLines, commandsOf, expandScript, scriptCalled, writesFiles } from './commands';

const scripts = new Map([
  ['build', 'pnpm fetch && next build --webpack'],
  ['fetch', 'jiti scripts/fetch.ts'],
  ['loop', 'pnpm loop'],
  ['lint', 'eslint .'],
]);

describe('commandsOf', () => {
  it('splits a line at every chaining operator', () => {
    expect(commandsOf('a x && b y || c; d | e')).toEqual([['a', 'x'], ['b', 'y'], ['c'], ['d'], ['e']]);
  });
});

describe('scriptCalled', () => {
  it.each([
    [['pnpm', 'lint'], 'lint'],
    [['pnpm', 'run', 'lint', '--fix'], 'lint'],
    [['npm', 'run', 'lint'], 'lint'],
    [['npm', 'lint'], undefined],
    [['pnpm', 'install'], undefined],
    [['pnpm', 'exec', 'lint'], undefined],
    [['pnpm', 'turbo', 'run', 'lint'], undefined],
    [['eslint', '.'], undefined],
  ])('%j', (words, expected) => {
    expect(scriptCalled(words, scripts)).toBe(expected);
  });
});

describe('expandScript', () => {
  it('replaces each called script by its own commands, once, and stops at a cycle', () => {
    expect(expandScript('build', scripts)).toEqual([['jiti', 'scripts/fetch.ts'], ['next', 'build', '--webpack']]);
    expect(expandScript('loop', scripts)).toEqual([]);
    expect(expandScript('missing', scripts)).toEqual([]);
  });
});

describe('writesFiles', () => {
  it.each([
    ['next build --webpack', true],
    ['vite build', true],
    ['vite dev', false],
    ['next dev', false],
    ['tsc --noEmit', false],
    ['tsc -p tsconfig.json', true],
    ['pagefind --site out', true],
    ['pnpm exec tsup src/index.ts', true],
    ['npx esbuild a.ts', true],
    ['CI=1 webpack', true],
    ['cp a b', true],
    ['echo x > out.txt', true],
    ['echo x >out.txt', true],
    ['echo x >> out.txt', true],
    ['echo x 2>&1', false],
    ['echo x > /dev/null', false],
    ['echo x 2>/dev/null', false],
    ['eslint .', false],
    ['vitest run', false],
    ['jiti scripts/fetch.ts', false],
  ])('%s', (command, expected) => {
    expect(writesFiles(command.split(' '))).toBe(expected);
  });
});

/** The 1-based line of the first line of `text` that contains `needle`. */
function lineOf(text: string, needle: string): number {
  return text.split('\n').findIndex((line) => line.includes(needle)) + 1;
}

describe('commandLines', () => {
  it('reads each non-comment line of a hook, joining backslash continuations', () => {
    const text = '# note\npnpm a \\\n  --b\n\npnpm c\n';

    expect(commandLines({ path: '.husky/pre-push', text })).toEqual([
      { file: '.husky/pre-push', line: lineOf(text, 'pnpm a'), text: 'pnpm a --b' },
      { file: '.husky/pre-push', line: lineOf(text, 'pnpm c'), text: 'pnpm c' },
    ]);
  });

  it('reads plain, quoted and block run values of a workflow', () => {
    const text = ['steps:', '  - run: pnpm a', "  - run: 'pnpm b'", '  - name: c', '    run: >-', '      pnpm c', '      pnpm d', '  - run: pnpm e'].join('\n');
    const expected = ['pnpm a', 'pnpm b', 'pnpm c', 'pnpm d', 'pnpm e'].map((command) => [lineOf(text, command), command]);

    expect(commandLines({ path: '.github/workflows/x.yml', text }).map((line) => [line.line, line.text])).toEqual(expected);
  });
});

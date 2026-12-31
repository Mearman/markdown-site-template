import { project, tester, turboJson } from '../test-support/project';

import { outputsDeclared } from './outputs-declared';

const scripts = {
  build: 'pnpm fetch && next build --webpack && pagefind --site out',
  bundle: 'esbuild src/index.ts --outfile=dist/index.js',
  check: 'pnpm build && vitest run',
  copy: 'cp a b',
  fetch: 'jiti scripts/fetch.ts',
  generate: 'jiti scripts/generate.ts',
  lint: 'eslint .',
  list: 'ls > /dev/null && echo done 2>&1',
  redirect: 'echo done > result.txt',
  typecheck: 'tsc --noEmit',
  typesEmit: 'tsc -p tsconfig.build.json',
  viaExec: 'FOO=1 pnpm exec tsup src/index.ts',
};
const filename = project({ 'package.json': JSON.stringify({ scripts }) });
const outputs = ['out/**'];

tester.run('outputs-declared', outputsDeclared, {
  invalid: [
    { code: turboJson({ build: { inputs: ['src/**'] } }), errors: [{ data: { command: 'next build --webpack', task: 'build' }, messageId: 'missing' }], filename },
    { code: turboJson({ build: { outputs: [] } }), errors: [{ data: { command: 'next build --webpack', task: 'build' }, messageId: 'missing' }], filename },
    { code: turboJson({ check: {} }), errors: [{ data: { command: 'next build --webpack', task: 'check' }, messageId: 'missing' }], filename },
    { code: turboJson({ bundle: {} }), errors: [{ data: { command: 'esbuild src/index.ts --outfile=dist/index.js', task: 'bundle' }, messageId: 'missing' }], filename },
    { code: turboJson({ copy: {} }), errors: [{ data: { command: 'cp a b', task: 'copy' }, messageId: 'missing' }], filename },
    { code: turboJson({ redirect: {} }), errors: [{ data: { command: 'echo done > result.txt', task: 'redirect' }, messageId: 'missing' }], filename },
    { code: turboJson({ typesEmit: {} }), errors: [{ data: { command: 'tsc -p tsconfig.build.json', task: 'typesEmit' }, messageId: 'missing' }], filename },
    { code: turboJson({ viaExec: {} }), errors: [{ data: { command: 'FOO=1 pnpm exec tsup src/index.ts', task: 'viaExec' }, messageId: 'missing' }], filename },
    { code: turboJson({ generate: {} }), errors: [{ data: { command: 'jiti scripts/generate.ts', task: 'generate' }, messageId: 'listed' }], filename, options: [{ writers: { generate: 'writes the generated files' } }] },
  ],
  valid: [
    { code: turboJson({ build: { outputs } }), filename },
    { code: turboJson({ check: { outputs } }), filename },
    { code: turboJson({ lint: {}, typecheck: {} }), filename },
    { code: turboJson({ list: {} }), filename },
    { code: turboJson({ fetch: {}, generate: {} }), filename },
    { code: turboJson({ generate: { outputs: ['generated/**'] } }), filename, options: [{ writers: { generate: 'writes the generated files' } }] },
    { code: turboJson({ unscripted: {} }), filename },
  ],
});

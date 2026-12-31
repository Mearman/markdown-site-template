import { project, tester, turboJson } from '../test-support/project';

import { inputsMatchFiles } from './inputs-match-files';

const filename = project({
  'package.json': '{"scripts":{}}',
  'posts/2026-01-01-a.md': 'x',
  'src/lib/a.ts': 'x',
  'src/components/b.tsx': 'x',
  'tsconfig.json': '{}',
});

tester.run('inputs-match-files', inputsMatchFiles, {
  invalid: [
    { code: turboJson({ lint: { inputs: ['lib/**'] } }), errors: [{ data: { glob: 'lib/**', task: 'lint' }, messageId: 'dead' }], filename },
    { code: turboJson({ lint: { inputs: ['src/**/*.mts'] } }), errors: [{ data: { glob: 'src/**/*.mts', task: 'lint' }, messageId: 'dead' }], filename },
    { code: turboJson({ lint: { inputs: ['src/**', 'post/**/*.md', 'tsconfig.json'] } }), errors: [{ data: { glob: 'post/**/*.md', task: 'lint' }, messageId: 'dead' }], filename },
    { code: turboJson({ lint: { inputs: ['tsconfig.base.json'] }, test: { inputs: ['$TURBO_ROOT$/missing.json'] } }), errors: [{ data: { glob: 'tsconfig.base.json', task: 'lint' }, messageId: 'dead' }, { data: { glob: '$TURBO_ROOT$/missing.json', task: 'test' }, messageId: 'dead' }], filename },
  ],
  valid: [
    { code: turboJson({ lint: { inputs: ['src/**', 'posts/**/*.md', 'tsconfig.json', 'package.json'] } }), filename },
    { code: turboJson({ lint: { inputs: ['src/**/*.{ts,tsx}'] } }), filename },
    { code: turboJson({ lint: { inputs: ['src/lib/?.ts', 'src/*/b.tsx', 'src'] } }), filename },
    { code: turboJson({ lint: { inputs: ['$TURBO_DEFAULT$', '!src/lib/**', '$TURBO_EXTEND$', '!never/**'] } }), filename },
    { code: turboJson({ lint: { inputs: ['$TURBO_ROOT$/tsconfig.json', './package.json', '**/*.md'] } }), filename },
    { code: turboJson({ lint: {} }), filename },
  ],
});

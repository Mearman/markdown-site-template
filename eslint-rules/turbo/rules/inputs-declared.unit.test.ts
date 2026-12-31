import { project, tester, turboJson } from '../test-support/project';

import { inputsDeclared } from './inputs-declared';

const filename = project({ 'package.json': '{"scripts":{}}' });

tester.run('inputs-declared', inputsDeclared, {
  invalid: [
    { code: turboJson({ lint: {} }), errors: [{ data: { task: 'lint' }, messageId: 'missing' }], filename },
    { code: turboJson({ lint: { outputs: ['out/**'] } }), errors: [{ data: { task: 'lint' }, messageId: 'missing' }], filename },
    { code: turboJson({ lint: { inputs: [] } }), errors: [{ data: { task: 'lint' }, messageId: 'empty' }], filename },
    { code: turboJson({ lint: { inputs: ['src/**'] }, test: {} }), errors: [{ data: { task: 'test' }, messageId: 'missing' }], filename },
  ],
  valid: [
    { code: turboJson({ lint: { inputs: ['src/**'] } }), filename },
    { code: turboJson({ lint: { inputs: ['$TURBO_DEFAULT$'] } }), filename },
    { code: '{}', filename },
    { code: JSON.stringify({ globalEnv: [] }), filename },
  ],
});

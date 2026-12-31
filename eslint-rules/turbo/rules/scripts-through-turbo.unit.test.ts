import { project, tester, turboJson } from '../test-support/project';

import { scriptsThroughTurbo } from './scripts-through-turbo';

const scripts = { build: 'next build', commitlint: 'commitlint', lint: 'eslint .', 'check:prose': 'jiti scripts/check-prose.ts' };
const base = { 'package.json': JSON.stringify({ scripts }) };
const tasks = turboJson({ 'check:prose': { inputs: ['a'] }, lint: { inputs: ['a'] } });

const clean = project({ ...base, '.husky/pre-push': 'pnpm install --frozen-lockfile\npnpm turbo run lint check:prose\n', '.husky/commit-msg': 'pnpm exec commitlint --edit "$1"\n' });
const hookBare = project({ ...base, '.husky/pre-commit': '# a comment about pnpm lint\npnpm check:prose --staged\n' });
const workflowBare = project({ ...base, '.github/workflows/ci.yml': 'jobs:\n  build:\n    steps:\n      - run: pnpm lint\n' });
const workflowBlock = project({
  ...base,
  '.github/workflows/ci.yml': 'jobs:\n  build:\n    steps:\n      - name: checks\n        run: |\n          pnpm install --frozen-lockfile\n          pnpm run lint &&\n            pnpm build\n      - run: pnpm turbo run lint\n',
});
const quoted = project({ ...base, '.github/workflows/ci.yaml': 'jobs:\n  build:\n    steps:\n      - run: "pnpm lint"\n' });
const exempted = project({ ...base, '.husky/pre-commit': 'pnpm check:prose --staged\n', '.github/workflows/ci.yml': 'jobs:\n  x:\n    steps:\n      - run: pnpm commitlint --from a --to b\n' });
const wrapper = project({ 'package.json': JSON.stringify({ scripts: { ...scripts, check: 'turbo run lint check:prose' } }), '.husky/pre-push': 'pnpm check >&2\n' });
const reasons = { commitlint: 'reads the commit range, not the tree', 'check:prose': 'reads the staged files from the index' };

tester.run('scripts-through-turbo', scriptsThroughTurbo, {
  invalid: [
    { code: tasks, errors: [{ data: { file: '.husky/pre-commit', line: 2, script: 'check:prose' }, messageId: 'bare' }], filename: hookBare },
    { code: tasks, errors: [{ data: { file: '.github/workflows/ci.yml', line: 4, script: 'lint' }, messageId: 'bare' }], filename: workflowBare },
    { code: tasks, errors: [{ data: { file: '.github/workflows/ci.yaml', line: 4, script: 'lint' }, messageId: 'bare' }], filename: quoted },
    {
      code: tasks,
      errors: [
        { data: { file: '.github/workflows/ci.yml', line: 7, script: 'lint' }, messageId: 'bare' },
        { data: { file: '.github/workflows/ci.yml', line: 8, script: 'build' }, messageId: 'noTask' },
      ],
      filename: workflowBlock,
    },
    { code: tasks, errors: [{ data: { file: '.husky/pre-commit', line: 1, script: 'check:prose' }, messageId: 'bare' }, { data: { file: '.github/workflows/ci.yml', line: 4, script: 'commitlint' }, messageId: 'noTask' }], filename: exempted },
    { code: tasks, errors: [{ data: { script: 'lint' }, messageId: 'stale' }], filename: clean, options: [{ exempt: { lint: 'nothing runs it directly' } }] },
  ],
  valid: [
    { code: tasks, filename: clean },
    { code: tasks, filename: wrapper },
    { code: tasks, filename: exempted, options: [{ exempt: reasons }] },
    { code: '{}', filename: clean },
  ],
});

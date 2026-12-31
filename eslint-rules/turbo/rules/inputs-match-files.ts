import type { JSONRuleDefinition } from '@eslint/json';

import { property, stringsOf, tasksOf } from '../lib/ast';
import { isCheckableGlob, matchingPaths } from '../lib/glob';
import { rootOf, trackedPaths } from '../lib/project';

/** Requires every `inputs` glob of every task to match at least one file git tracks (`git ls-files`), so a renamed or removed directory cannot leave an entry that hashes nothing. Negations (`!glob`) and the tokens `$TURBO_DEFAULT$` and `$TURBO_EXTEND$` are not checked; a negation does not subtract from the files a positive glob matches. Globs are matched the way `lib/glob.ts` documents. */
export const inputsMatchFiles: JSONRuleDefinition<{ MessageIds: 'dead' }> = {
  create(context) {
    return {
      Document(document) {
        const tasks = tasksOf(document);
        const tracked = tasks.length === 0 ? [] : trackedPaths(rootOf(context.filename));
        for (const task of tasks) {
          const inputs = task.body === undefined ? undefined : property(task.body, 'inputs');
          if (inputs?.type !== 'Array') {
            continue;
          }
          for (const entry of stringsOf(inputs)) {
            if (isCheckableGlob(entry.value) && matchingPaths(entry.value, tracked).length === 0) {
              context.report({ data: { glob: entry.value, task: task.name }, loc: entry.loc, messageId: 'dead' });
            }
          }
        }
      },
    };
  },
  meta: {
    docs: { description: 'Require every Turborepo task input glob to match a tracked file.' },
    languages: ['json/json', 'json/jsonc'],
    messages: { dead: 'Input "{{glob}}" of task "{{task}}" matches no tracked file, so it hashes nothing; fix or remove it.' },
    type: 'problem',
  },
};

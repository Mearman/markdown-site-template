import type { JSONRuleDefinition } from '@eslint/json';

import { property, tasksOf } from '../lib/ast';

/** Requires every task in turbo.json to declare `inputs`. A task with no `inputs`, or an empty list, is hashed over every tracked file in the package, so any edit anywhere reruns it; `["$TURBO_DEFAULT$"]` says the same on purpose, for a task that does read the whole tree. */
export const inputsDeclared: JSONRuleDefinition<{ MessageIds: 'empty' | 'missing' }> = {
  create(context) {
    return {
      Document(document) {
        for (const task of tasksOf(document)) {
          const inputs = task.body === undefined ? undefined : property(task.body, 'inputs');
          if (inputs === undefined) {
            context.report({ data: { task: task.name }, loc: task.member.name.loc, messageId: 'missing' });
          } else if (inputs.type === 'Array' && inputs.elements.length === 0) {
            context.report({ data: { task: task.name }, loc: inputs.loc, messageId: 'empty' });
          }
        }
      },
    };
  },
  meta: {
    docs: { description: 'Require every Turborepo task to declare the files it reads.' },
    languages: ['json/json', 'json/jsonc'],
    messages: {
      empty: 'Task "{{task}}" has an empty "inputs", so Turborepo hashes every file in the package; list the files it reads, or "$TURBO_DEFAULT$" if it reads them all.',
      missing: 'Task "{{task}}" declares no "inputs", so Turborepo hashes every file in the package; list the files it reads, or "$TURBO_DEFAULT$" if it reads them all.',
    },
    type: 'problem',
  },
};

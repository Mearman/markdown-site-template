import type { JSONRuleDefinition } from '@eslint/json';

import { expandScript, writesFiles } from '../lib/commands';
import { packageScripts, rootOf } from '../lib/project';
import { property, tasksOf } from '../lib/ast';

type Options = [{ writers?: Record<string, string> }?];

/** Requires every task whose script writes files to declare non-empty `outputs`, so a cache hit restores what the run would have written. A task's script is the package.json script of the same name; it writes files when one of its commands, after expanding each `pnpm <script>` it calls, is a known file writer (`writesFiles` in lib/commands.ts). The `writers` option names the tasks whose scripts write from inside a program the command line does not reveal, each with the reason. */
export const outputsDeclared: JSONRuleDefinition<{ MessageIds: 'listed' | 'missing'; RuleOptions: Options }> = {
  create(context) {
    const scripts = packageScripts(rootOf(context.filename));
    const writers = context.options[0]?.writers ?? {};

    return {
      Document(document) {
        for (const task of tasksOf(document)) {
          const outputs = task.body === undefined ? undefined : property(task.body, 'outputs');
          if (outputs?.type === 'Array' && outputs.elements.length > 0) {
            continue;
          }
          const command = expandScript(task.name, scripts).find(writesFiles)?.join(' ');
          if (command !== undefined) {
            context.report({ data: { command, task: task.name }, loc: task.member.name.loc, messageId: 'missing' });
          } else if (Object.hasOwn(writers, task.name)) {
            context.report({ data: { command: scripts.get(task.name) ?? task.name, task: task.name }, loc: task.member.name.loc, messageId: 'listed' });
          }
        }
      },
    };
  },
  meta: {
    docs: { description: 'Require every Turborepo task that writes files to declare its outputs.' },
    languages: ['json/json', 'json/jsonc'],
    messages: {
      listed: 'Task "{{task}}" is listed as a writer but declares no "outputs", so a cache hit would not restore what "{{command}}" writes.',
      missing: 'Task "{{task}}" writes files ("{{command}}") but declares no "outputs", so a cache hit would not restore them.',
    },
    schema: [{ additionalProperties: false, properties: { writers: { additionalProperties: { minLength: 1, type: 'string' }, type: 'object' } }, type: 'object' }],
    type: 'problem',
  },
};

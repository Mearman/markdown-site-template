import type { JSONRuleDefinition } from '@eslint/json';

import { commandLines, commandsOf, scriptCalled } from '../lib/commands';
import { hookAndWorkflowFiles, packageScripts, rootOf } from '../lib/project';
import { tasksOf } from '../lib/ast';

type Options = [{ exempt?: Record<string, string> }?];

/** Requires the package.json scripts that a husky hook (`.husky/*`) or a workflow (`.github/workflows/*.yml`) runs through pnpm to have a Turborepo task, and to be run as `pnpm turbo run <task>` rather than as the bare script, so the hook and CI share one cache. A script whose own command is `turbo run` may be run bare, since it already goes through Turborepo. A hook line is a command line; a workflow's commands are its `run:` values, plain, quoted or block scalars. The `exempt` option lists the scripts that may run bare, each with the reason, and a listed script that nothing runs is reported so the list cannot go stale. */
export const scriptsThroughTurbo: JSONRuleDefinition<{ MessageIds: 'bare' | 'noTask' | 'stale'; RuleOptions: Options }> = {
  create(context) {
    const root = rootOf(context.filename);
    const scripts = packageScripts(root);
    const exempt = context.options[0]?.exempt ?? {};

    return {
      Document(document) {
        const taskNames = new Set(tasksOf(document).map((task) => task.name));
        const run = new Set<string>();
        const reported = new Set<string>();
        for (const file of hookAndWorkflowFiles(root)) {
          for (const line of commandLines(file)) {
            for (const words of commandsOf(line.text)) {
              const script = scriptCalled(words, scripts);
              if (script === undefined) {
                continue;
              }
              run.add(script);
              const key = `${line.file}:${String(line.line)}:${script}`;
              // A script that is itself a `turbo run` already shares the cache.
              if (scripts.get(script)?.startsWith('turbo run ') === true || Object.hasOwn(exempt, script) || reported.has(key)) {
                continue;
              }
              reported.add(key);
              context.report({ data: { file: line.file, line: line.line, script }, loc: document.loc, messageId: taskNames.has(script) ? 'bare' : 'noTask' });
            }
          }
        }
        for (const script of Object.keys(exempt)) {
          if (!run.has(script)) {
            context.report({ data: { script }, loc: document.loc, messageId: 'stale' });
          }
        }
      },
    };
  },
  meta: {
    docs: { description: 'Require hooks and workflows to run package scripts through turbo run.' },
    languages: ['json/json', 'json/jsonc'],
    messages: {
      bare: '{{file}}:{{line}} runs "pnpm {{script}}" directly; run it as "pnpm turbo run {{script}}" so it shares Turborepo\'s cache, or list the script under this rule\'s "exempt" option with the reason.',
      noTask: '{{file}}:{{line}} runs the script "{{script}}", which has no task in turbo.json; add the task, or list the script under this rule\'s "exempt" option with the reason.',
      stale: 'The script "{{script}}" is exempt but no hook or workflow runs it with pnpm; remove the exemption.',
    },
    schema: [{ additionalProperties: false, properties: { exempt: { additionalProperties: { minLength: 1, type: 'string' }, type: 'object' } }, type: 'object' }],
    type: 'problem',
  },
};

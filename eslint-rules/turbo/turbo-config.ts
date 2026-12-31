import { inputsDeclared } from './rules/inputs-declared';
import { inputsMatchFiles } from './rules/inputs-match-files';
import { outputsDeclared } from './rules/outputs-declared';
import { scriptsThroughTurbo } from './rules/scripts-through-turbo';

/** ESLint rules that lint a Turborepo `turbo.json` against the repository around it. Register the plugin under any namespace, apply it to `turbo.json` with the `json/json` language (`@eslint/json`), and enable the four rules. */
export const turboConfig = {
  meta: { name: 'turbo-config' },
  rules: {
    'inputs-declared': inputsDeclared,
    'inputs-match-files': inputsMatchFiles,
    'outputs-declared': outputsDeclared,
    'scripts-through-turbo': scriptsThroughTurbo,
  },
};

export default turboConfig;

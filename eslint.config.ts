import { defineConfig } from 'eslint/config';
import exadev from '@exadev/eslint-config';

import { proseConfig } from './eslint-rules/prose/prose-config';
import { qualityConfig } from './eslint-rules/quality/quality-config';
import turboConfig from './eslint-rules/turbo/turbo-config';

export default defineConfig(
  {
    languageOptions: {
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname },
    },
    settings: { react: { version: '19.3' } },
  },
  ...exadev,
  {
    /* The graph layout and routing run at build time on whatever machine builds the site, and their output is checked and cached, so it must be the same bits everywhere. Basic arithmetic and Math.sqrt are correctly rounded under IEEE 754; these functions are not, and V8 gives different last bits for them on x64 and arm64, which the force layout amplifies into a different drawing. */
    files: ['src/lib/graph-*.ts', 'src/lib/routing.ts', 'src/lib/local-graph.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['acos', 'acosh', 'asin', 'asinh', 'atan', 'atan2', 'atanh', 'cbrt', 'cos', 'cosh', 'exp', 'expm1', 'log', 'log10', 'log1p', 'log2', 'pow', 'sin', 'sinh', 'tan', 'tanh'].map((property) => ({
          message: 'Not correctly rounded, so its last bits differ between machines and the layout with them; use basic arithmetic and Math.sqrt.',
          object: 'Math',
          property,
        })),
      ],
      'no-restricted-syntax': ['error', { message: 'Exponentiation is Math.pow, which is not correctly rounded; multiply, or use a constant.', selector: "BinaryExpression[operator='**'], AssignmentExpression[operator='**=']" }],
    },
  },
  {
    /* Every link is a plain anchor on purpose: a move between pages must be a document navigation for the browser's cross-document view transition to animate the site name, which a client-side Link navigation would skip. */
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  {
    /* next/font/google downloads from Google Fonts during the build, so a network timeout there fails the deploy; the font files come from the @fontsource package instead. */
    rules: { 'no-restricted-imports': ['error', { paths: [{ message: 'It downloads the font at build time; use next/font/local with the @fontsource files.', name: 'next/font/google' }] }] },
  },
  {
    /* The build and its scripts read other people's servers, where one dropped connection would fail the deploy. The graph worker runs in the browser. */
    files: ['src/lib/**/*.ts', 'scripts/**/*.ts'],
    ignores: ['src/lib/fetch-retry.ts', 'src/lib/graph-browser.worker.ts'],
    rules: { 'no-restricted-globals': ['error', { message: 'Use fetchWithRetry from src/lib/fetch-retry, which asks again after a dropped connection.', name: 'fetch' }] },
  },
  {
    /* turbo.json is linted against the repository around it, so the cache hashes what each task reads and writes and the hooks and CI share it; the rules and their heuristics are in docs/task-caching.md. */
    files: ['turbo.json'],
    plugins: { turbo: turboConfig },
    rules: {
      'turbo/inputs-declared': 'error',
      'turbo/inputs-match-files': 'error',
      'turbo/outputs-declared': ['error', { writers: { 'generate:font': 'a jiti script that writes the Ubuntu font metrics table, which the command line does not show', titles: 'a jiti script that writes the fetched page titles', 'route:graph': 'a jiti script that writes the graph route cache, which the command line does not show' } }],
      'turbo/scripts-through-turbo': [
        'error',
        {
          exempt: {
            'check:binary': 'the pre-commit hook runs it with --staged, which reads the git index, and a Turborepo hash covers the working tree, so a replayed result would not describe what is staged',
            'check:screen': 'the git hooks run it with --staged, --commit-msg and --range against the git index, commit message and pushed history rather than the working tree',
            commitlint: 'CI checks the commit messages of the pull request range, which no tracked file holds',
          },
        },
      ],
    },
  },
  /* The slugs, titles, descriptions and card artwork of the site's pages; the rules are described in docs/checks.md. */
  qualityConfig(),
  /* The prose of posts, pages, topics, repository notes, the README and docs/; the rules are described in docs/prose-checks.md. Last, so no block above reaches into its language. */
  proseConfig(import.meta.dirname),
);

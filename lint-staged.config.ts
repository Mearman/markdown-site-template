import type { Configuration } from 'lint-staged';

const config = {
  '*.{ts,tsx,json,jsonc}': 'eslint --fix --cache --cache-location node_modules/.cache/eslint/.eslintcache --no-warn-ignored',
  '{README.md,{docs,posts,pages,topics,repos}/**/*.md}': ['jiti scripts/fix-wayback.ts', 'eslint --no-warn-ignored'],
} satisfies Configuration;

export default config;

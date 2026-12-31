import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import { defineConfig } from 'vitest/config';

/* Whole-export scans share CPU with the graph checks and visit every generated page. */
const builtTestTimeout = 60_000;

/* A test that first loads a large module graph or reads the whole content tree does little work of its own but can wait far past Vitest's default on a loaded machine, or while test/task-inputs traces every read. This bounds a hang, not speed. */
const unitTestTimeout = 30_000;

export default defineConfig({
  plugins: [vanillaExtractPlugin()],
  test: {
    projects: [
      { extends: true, test: { include: ['test/**/*.unit.test.ts', 'eslint-rules/**/*.unit.test.ts'], exclude: ['test/built/**'], name: 'unit', testTimeout: unitTestTimeout } },
      { extends: true, test: { include: ['test/built/**/*.integration.test.ts'], name: 'built-output', testTimeout: builtTestTimeout } },
      { extends: true, test: { include: ['test/task-inputs/**/*.integration.test.ts'], name: 'task-inputs' } },
    ],
  },
});

import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';
import { TIMING_FILES } from './test/timing-files.js';

// The files that time answers with the wall clock (test/timing-files.ts):
// on their own, one file at a time, after the main suite (`pnpm test`).
export default mergeConfig(
  { ...base, test: { ...base.test, include: [], exclude: [] } },
  defineConfig({
    test: {
      include: TIMING_FILES,
      fileParallelism: false,
    },
  }),
);

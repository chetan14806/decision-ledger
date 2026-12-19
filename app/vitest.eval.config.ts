import { defineConfig } from 'vitest/config';

// Offline eval (fakes only, no network). Passes with no scenarios yet: WP10 adds eval/eval.test.ts.
export default defineConfig({
  test: {
    include: ['eval/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
});

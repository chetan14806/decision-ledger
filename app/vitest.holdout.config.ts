import { defineConfig } from 'vitest/config';

// Frozen holdout (eval/holdout). Separate from `npm run eval` so the dev eval is never mixed with it.
export default defineConfig({
  test: { include: ['eval/holdout-runner.ts'], environment: 'node' },
});

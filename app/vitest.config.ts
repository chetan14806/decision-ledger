import { defineConfig } from 'vitest/config';

// Unit tests. The offline eval has its own config (vitest.eval.config.ts).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    environment: 'node',
    restoreMocks: true,
  },
});

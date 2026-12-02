import { defineConfig } from 'vitest/config';

// Providers are injected with explicit @Inject() tokens, so no decorator-metadata transform
// (SWC) is needed: Vite's built-in TypeScript transform handles legacy decorators.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    setupFiles: ['test/setup-env.ts'],
    // e2e suites share one database; run files sequentially.
    fileParallelism: false,
  },
});

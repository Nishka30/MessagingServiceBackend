import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000, // PGlite (WASM Postgres) cold start is several seconds
    hookTimeout: 60000,
  },
});

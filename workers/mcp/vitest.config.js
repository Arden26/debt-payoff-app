import { defineConfig } from 'vitest/config';

// The Claude connector's tests (npm run test:mcp from the repo root). The integration test starts
// the real Worker locally with wrangler, so it gets a longer timeout.
export default defineConfig({
  test: {
    environment: 'node',
    root: new URL('.', import.meta.url).pathname,
    include: ['test/**/*.test.js'],
    testTimeout: 60000,
    hookTimeout: 120000,
  },
});

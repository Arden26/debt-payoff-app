import { defineConfig } from 'vitest/config';

export default defineConfig({
  // JSX in component tests uses React's automatic runtime, like the app build.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{js,jsx}'],
  },
});

import { defineConfig, devices } from '@playwright/test';

/** The tester's walk (tester/walk.spec.js): one tall iPhone, one at a time, to stay out of the way. */
export default defineConfig({
  testDir: 'tester',
  workers: 1,
  timeout: 8 * 60_000,
  reporter: 'dot',
  outputDir: 'test-results/tester',
  use: {
    ...devices['iPhone 13'],
    browserName: 'chromium',
    viewport: { width: 440, height: 956 },
    baseURL: 'http://localhost:4174',
    timezoneId: 'America/Los_Angeles',
    locale: 'en-US',
    serviceWorkers: 'block',
  },
  webServer: { command: 'npx vite preview --port 4174 --strictPort', url: 'http://localhost:4174', timeout: 60_000 },
});

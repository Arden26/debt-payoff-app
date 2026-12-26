import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (npm run e2e). They run the production build with `vite preview` and mock
 * every /api call (see e2e/fixtures.js), so no account or network is needed.
 */
// Set by the Mac mini release job, which shares its machine with other work: fewer tests at once,
// two retries so a busy moment doesn't block a release, and always its own preview server.
const MINI = Boolean(process.env.MINI_RELEASE);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: MINI ? 2 : process.env.CI ? 1 : 0,
  workers: MINI || process.env.CI ? 2 : undefined,
  // Dots locally: a passing run prints a few lines, not one per test (Claude reads this output, and
  // it counts against usage). Failures still print in full.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'dot',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: 'http://localhost:4173',
    timezoneId: 'America/Los_Angeles',
    locale: 'en-US',
    serviceWorkers: 'block',
    trace: 'off',
  },
  projects: [
    { name: 'iphone', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    // The same iPhone in Safari's own engine (WebKit), the closest free stand-in for a real iPhone.
    // Local only (npm run verify); the cloud E2E run sticks to Chromium to save Actions minutes.
    ...(process.env.CI ? [] : [{ name: 'iphone-safari', use: { ...devices['iPhone 13'] } }]),
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !MINI && !process.env.CI,
    timeout: 60_000,
  },
});

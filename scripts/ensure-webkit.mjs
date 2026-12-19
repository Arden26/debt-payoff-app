/**
 * The e2e suite also runs every test as an iPhone in Safari's engine (WebKit, the `iphone-safari`
 * Playwright project). This installs that browser the first time, free and local: no account, no
 * card, no Actions minutes. Runs before `npm run e2e`. Skipped in CI, where only Chromium runs.
 */
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { webkit } from '@playwright/test';

if (process.env.CI) process.exit(0);

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const canLaunch = async () => {
  try { const b = await webkit.launch(); await b.close(); return true; } catch { return false; }
};

if (!existsSync(webkit.executablePath())) {
  console.log('Installing WebKit (Safari engine) for the iPhone tests, once…');
  run('npx playwright install webkit');
}
if (!(await canLaunch())) {
  // Linux machines need WebKit's system libraries; this needs root (it uses apt).
  if (process.platform === 'linux' && process.getuid?.() === 0) {
    console.log('Installing the system libraries WebKit needs, once…');
    run('npx playwright install-deps webkit');
  }
  if (!(await canLaunch())) {
    console.error('WebKit won\'t start. Run `npx playwright install-deps webkit` (needs sudo) and try again.');
    process.exit(1);
  }
}

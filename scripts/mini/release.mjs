#!/usr/bin/env node
/**
 * FinanceOS release job for the Mac mini. Always running (launchd, see install.sh), it:
 *
 *   1. checks GitHub for a new commit on main every few minutes (the repo is public: no login),
 *   2. runs `npm run verify` on it (lint, typecheck, unit, connector tests, build, every e2e test
 *      including the iPhone-in-Safari ones), and stops there if anything fails,
 *   3. uploads that exact build to Cloudflare Pages (Direct Upload: Cloudflare builds nothing),
 *      plus the connector and reminders Workers when their code changed,
 *   4. checks the live site serves the new build (/version.json) and says how it went.
 *
 * No GitHub Actions minutes, no Cloudflare builds and no Claude session. It keeps going as long as
 * the mini is on and online, and a commit that fails is never retried: the next commit is.
 *
 * Settings come from the environment (install.sh writes ~/financeos-release/env, mode 600):
 *   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID   to deploy (or leave them out and run
 *                   `npx wrangler login` once on the mini)
 *   NOTIFY_URL      optional: gets a JSON POST after each release or failure
 *   POLL_SECONDS    optional, default 180
 *   RELEASE_HOME    optional, default ~/financeos-release (repo checkout, state, logs)
 *
 * Flags: --once (one check, then exit), --dry-run (verify but don't deploy), --force (release the
 * newest commit even if it was released or failed already).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { workersToDeploy, docsOnly, nextStep, isLive, tail, shortNote } from './lib.mjs';
// Import nothing else from this folder up here: the installed run.sh copies only this file and lib.mjs
// next to each other, so any other import stops the job from starting. Load it from REPO when needed.

const args = new Set(process.argv.slice(2));
const ONCE = args.has('--once');
const DRY = args.has('--dry-run');
let FORCE = args.has('--force');

const HOME = process.env.RELEASE_HOME || join(homedir(), 'financeos-release');
const REPO = join(HOME, 'repo');
const STATE = join(HOME, 'state.json');
const LOG = join(HOME, 'release.log');
const LOCK = join(HOME, 'release.lock');
const REPO_URL = process.env.REPO_URL || 'https://github.com/Arden26/debt-payoff-app.git';
const LIVE_URL = process.env.LIVE_URL || 'https://debt-payoff-app.pages.dev';
const POLL = Math.max(60, Number(process.env.POLL_SECONDS) || 180) * 1000;
const VERIFY_TIMEOUT = 60 * 60 * 1000;
// Its own browsers: Playwright removes builds no project it knows of needs, so in the shared folder
// another project's install can take this one's away.
process.env.PLAYWRIGHT_BROWSERS_PATH ||= join(HOME, 'browsers');

mkdirSync(HOME, { recursive: true });

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}`;
  console.log(text);
  appendFileSync(LOG, `${text}\n`);
}

function readState() {
  try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; }
}
function writeState(patch) {
  const next = { ...readState(), ...patch, updatedAt: new Date().toISOString() };
  writeFileSync(STATE, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** Runs a command; resolves { code, out }. Output also goes to the log file. */
function run(cmd, cmdArgs, { cwd = REPO, env = {}, timeout = 20 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    // CI must stay unset: it would skip the iPhone-in-Safari tests.
    const childEnv = { ...process.env, ...env };
    delete childEnv.CI;
    const child = spawn(cmd, cmdArgs, { cwd, env: childEnv });
    let out = '';
    const take = (chunk) => { out += chunk; appendFileSync(LOG, chunk); if (out.length > 200_000) out = out.slice(-100_000); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => { out += `\nTimed out after ${Math.round(timeout / 60000)} min\n`; child.kill('SIGTERM'); }, timeout);
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: 127, out: `${out}\n${err.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }); });
  });
}

async function must(cmd, cmdArgs, opts) {
  const res = await run(cmd, cmdArgs, opts);
  if (res.code !== 0) {
    const err = new Error(`${cmd} ${cmdArgs.join(' ')} failed (exit ${res.code})`);
    err.out = res.out;
    throw err;
  }
  return res.out.trim();
}

async function notify(status, update) {
  log(`${status}: ${update}`);
  const url = process.env.NOTIFY_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: 'FinanceOS',
        task: 'Mac mini releases',
        update: shortNote(update),
        left_off: shortNote(status === 'blocked' ? 'Release stopped; live app unchanged' : 'Waiting for the next commit on main', 160),
        status: status === 'blocked' ? 'blocked' : 'active',
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    log(`Notify failed: ${err.message}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureRepo() {
  if (!existsSync(join(REPO, '.git'))) {
    log(`Cloning ${REPO_URL}`);
    await must('git', ['clone', '--quiet', REPO_URL, REPO], { cwd: HOME });
  }
  await must('git', ['fetch', '--quiet', 'origin', 'main']);
  return must('git', ['rev-parse', 'FETCH_HEAD']);
}

/** Installs packages only when a lock file changed since the last install. */
async function installIfNeeded(state) {
  const lock = readFileSync(join(REPO, 'package-lock.json'), 'utf8');
  const mcpLock = readFileSync(join(REPO, 'workers/mcp/package-lock.json'), 'utf8');
  const key = `${lock.length}:${hash(lock)}|${mcpLock.length}:${hash(mcpLock)}`;
  if (state.installed === key && existsSync(join(REPO, 'node_modules')) && existsSync(join(REPO, 'workers/mcp/node_modules'))) return;
  log('Installing packages');
  await must('npm', ['ci', '--no-audit', '--no-fund']);
  await must('npm', ['ci', '--no-audit', '--no-fund', '--prefix', 'workers/mcp']);
  writeState({ installed: key });
}

/** Makes sure this checkout's browser builds are there. Quick when they already are. */
async function ensureBrowsers() {
  await must('npx', ['playwright', 'install', 'chromium', 'webkit']);
}

function hash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

async function waitUntilLive(built) {
  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${LIVE_URL}/version.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const live = res.ok ? await res.json() : null;
      if (isLive(live, built)) {
        const page = await fetch(`${LIVE_URL}/?t=${Date.now()}`, { signal: AbortSignal.timeout(15000) });
        if (page.ok) return true;
      }
    } catch { /* not yet */ }
    await sleep(10000);
  }
  return false;
}

async function release(sha, state) {
  const short = sha.slice(0, 7);
  await must('git', ['checkout', '--quiet', '--force', sha]);
  await must('git', ['clean', '-fdq', '-e', 'node_modules', '-e', 'workers/mcp/node_modules']);
  const subject = await must('git', ['log', '-1', '--format=%s', sha]);
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  const label = `${pkg.version} (${short}) "${subject.slice(0, 80)}"`;

  let changed = [];
  if (state.released) {
    const diff = await run('git', ['diff', '--name-only', state.released, sha]);
    changed = diff.code === 0 ? diff.out.split('\n').filter(Boolean) : [];
  }
  const firstRun = !state.released;
  if (!firstRun && !FORCE && docsOnly(changed)) {
    writeState({ released: sha });
    log(`${short}: docs only, nothing to release`);
    return;
  }

  log(`Releasing ${label}`);
  await installIfNeeded(state);
  await ensureBrowsers();

  const verify = await run('npm', ['run', 'verify'], { env: { MINI_RELEASE: '1' }, timeout: VERIFY_TIMEOUT });
  if (verify.code !== 0) {
    writeState({ failed: sha, lastFailure: { sha, at: new Date().toISOString(), output: tail(verify.out, 40) } });
    await notify('blocked', `FinanceOS ${pkg.version} (${short}) failed its checks, so it was not released. The live app is unchanged. Details in ~/financeos-release/release.log.`);
    return;
  }
  if (DRY) { log(`${short}: verify passed (dry run, not deployed)`); return; }

  // A token in the env file, or else the mini's own `wrangler login`.
  if (!process.env.CLOUDFLARE_API_TOKEN && (await run('npx', ['wrangler', 'whoami'])).out.includes('not authenticated')) {
    writeState({ failed: sha });
    await notify('blocked', `FinanceOS ${pkg.version} passed its checks but can't deploy: Cloudflare isn't signed in on the mini.`);
    return;
  }

  // The Apple Pay tap shortcut: only a Mac can sign it. Never blocks a release (it logs and skips).
  await run('node', ['scripts/shortcut/sign.mjs', 'dist'], { timeout: 3 * 60 * 1000 });

  const built = JSON.parse(readFileSync(join(REPO, 'dist/version.json'), 'utf8'));
  try {
    await must('npx', ['wrangler', 'pages', 'deploy', 'dist', '--project-name=debt-payoff-app', '--branch=main',
      `--commit-hash=${sha}`, `--commit-message=${subject.slice(0, 200)}`, '--commit-dirty=true']);
    const workers = workersToDeploy(changed, { all: firstRun || FORCE });
    if (workers.mcp) await must('npx', ['wrangler', 'deploy'], { cwd: join(REPO, 'workers/mcp') });
    if (workers.reminders) await must('npx', ['--yes', 'wrangler@4', 'deploy'], { cwd: join(REPO, 'workers/reminders') });
  } catch (err) {
    writeState({ failed: sha, lastFailure: { sha, at: new Date().toISOString(), output: tail(err.out || err.message, 40) } });
    await notify('blocked', `FinanceOS ${pkg.version} (${short}) passed its checks but the upload to Cloudflare failed. Details in ~/financeos-release/release.log.`);
    return;
  }

  if (await waitUntilLive(built)) {
    writeState({ released: sha, failed: null, releasedVersion: pkg.version, releasedAt: new Date().toISOString() });
    await notify('active', `FinanceOS ${pkg.version} is live: ${subject.slice(0, 100)}`);
  } else {
    writeState({ failed: sha });
    await notify('blocked', `FinanceOS ${pkg.version} (${short}) was uploaded but the live site still shows the old build after 5 minutes.`);
  }
}

/** After a release, and once a day: the tester walks the live build (tester.mjs). */
async function test(state, sha) {
  if (DRY || state.released !== sha || !existsSync(join(REPO, 'dist/version.json'))) return;
  try {
    const { runTester, due, busy } = await import(pathToFileURL(join(REPO, 'scripts/mini/tester.mjs')).href);
    if (!due(state, sha) || busy()) return;
    await ensureBrowsers();
    writeState({ testedSha: sha, testedAt: Date.now() }); // once, even if it fails
    await runTester({ home: HOME, repo: REPO, run, log, liveUrl: LIVE_URL });
  } catch (err) {
    log(`Tester failed: ${err.message}`);
  }
}

async function tick() {
  const state = readState();
  const sha = await ensureRepo();
  const step = FORCE ? 'release' : nextStep(state, sha);
  if (step !== 'release') {
    await test(state, sha);
    return false;
  }
  await release(sha, state);
  FORCE = false;
  return true;
}

// One job at a time, even if launchd and a manual run overlap.
function takeLock() {
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, 'utf8'));
    try { process.kill(pid, 0); log(`Another release job is running (pid ${pid}); exiting.`); process.exit(0); } catch { /* stale */ }
  }
  writeFileSync(LOCK, String(process.pid));
  const free = () => { try { rmSync(LOCK); } catch { /* gone */ } };
  process.on('exit', free);
  process.on('SIGINT', () => process.exit(0));
  process.on('SIGTERM', () => process.exit(0));
}

takeLock();
log(`Release job started (${ONCE ? 'once' : `every ${POLL / 1000}s`}${DRY ? ', dry run' : ''})`);
for (;;) {
  try {
    // After each release attempt the job exits and launchd starts it again, so it always runs the
    // newest copy of this script (run.sh fetches it from main first).
    if ((await tick()) && !ONCE) process.exit(0);
  } catch (err) {
    // Usually offline or GitHub unreachable: say it in the log and try again next round.
    log(`Check failed: ${err.message}\n${tail(err.out, 15)}`);
  }
  if (ONCE) break;
  await sleep(POLL);
}

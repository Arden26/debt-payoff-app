/**
 * The tester on the Mac mini: walks the released build with made-up data (tester/walk.spec.js) and
 * sends what it finds to the app's bug log. Run by the release job after each release and once a
 * day, one browser at low priority, and only when the mini isn't busy.
 *
 * Its key is made here and kept in ~/financeos-release/tester-key (mode 600); only its fingerprint
 * is written to the database, with the mini's own wrangler login. Nothing to set up by hand.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';

export const DAY = 24 * 3600 * 1000;
export const due = (state, sha, now = Date.now()) => state.testedSha !== sha || now - (state.testedAt || 0) > DAY;
/** Leave the mini alone while it has other work. */
export const busy = (load = loadavg()[0], cores = cpus().length) => load > cores * 0.7;

function key(home) {
  const file = join(home, 'tester-key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}

export async function runTester({ home, repo, run, log, liveUrl }) {
  const out = join(home, 'findings');
  rmSync(out, { recursive: true, force: true });
  const walk = await run('nice', ['-n', '15', 'npx', 'playwright', 'test', '-c', 'playwright.tester.config.js'], { env: { TESTER_OUT: out }, timeout: 20 * 60 * 1000 });
  if (walk.code !== 0) { log('Tester: the walk did not finish'); return false; }
  const reports = readdirSync(out).flatMap((f) => JSON.parse(readFileSync(join(out, f), 'utf8')));

  const secret = key(home);
  const print = createHash('sha256').update(secret).digest('hex'); // hex only: safe inside the SQL
  const sql = `CREATE TABLE IF NOT EXISTS bug_config (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO bug_config (key, value) VALUES ('tester', '${print}') ON CONFLICT(key) DO UPDATE SET value = excluded.value;`;
  const saved = await run('npx', ['wrangler', 'd1', 'execute', 'financeos-db', '--remote', '--env', 'production', '--command', sql], { cwd: repo });
  if (saved.code !== 0) { log('Tester: could not register its key with the database'); return false; }

  const res = await fetch(`${liveUrl}/api/bug-report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tester-Key': secret },
    body: JSON.stringify({ reports }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) { log(`Tester: the bug log answered ${res.status}`); return false; }
  log(`Tester: walked the app, ${reports.reduce((n, r) => n + r.auto.findings.length, 0)} findings sent`);
  return true;
}

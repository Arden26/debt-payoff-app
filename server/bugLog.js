/**
 * The bug log: everything the app notices about itself (screen checks, crashes, a stuck screen),
 * one row per distinct problem, kept until it is fixed. New problems are pushed to Claude the
 * moment they arrive by firing a Claude Code task's API trigger; no scheduled job. See
 * docs/SCREEN_BUGS.md.
 *
 * Reports come from people's devices, so nothing free-form is passed on: every field sent to
 * Claude is checked against a fixed list or a narrow pattern here. A crash's error message stays
 * in the log for the owner and is never sent.
 */
import { FIXED_BUGS } from '../src/data/fixedBugs.js';
import { serverReady, serverRoute } from './aiRoute.js';

export const CHECKS = ['page-wider', 'off-screen', 'clipped-text', 'overlap', 'covered', 'dead-tap', 'blank-page', 'crash', 'stuck-screen',
  'touching', 'empty-space', 'under-clock', 'stuck-highlight'];
/** These can be a quirk of one moment, so they wait until a second report before Claude is woken. */
const NEEDS_TWO = new Set(['clipped-text', 'overlap', 'covered', 'dead-tap', 'empty-space']);
export const FIRES_PER_DAY = 2;
const PER_FIRE = 8;
const MAX_ROWS = 500;
const RETRY_MS = 3 * 86400000;
const DAY = 86400000;
export const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]{6,60}\/fire$/;
export const FIRE_TOKEN = /^sk-ant-oat01-[A-Za-z0-9_-]{20,300}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bug_log (
    sig TEXT PRIMARY KEY,
    check_id TEXT NOT NULL,
    page TEXT NOT NULL,
    target TEXT NOT NULL,
    facts TEXT NOT NULL,
    note TEXT,
    version TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    fired_at INTEGER,
    session_url TEXT,
    fixed_version TEXT
  )`,
  'CREATE TABLE IF NOT EXISTS bug_fires (at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS bug_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
];
const ready = new WeakSet();
async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  ready.add(db);
}

const num = (v) => Math.min(100000, Math.max(0, Math.round(Number(v)) || 0));
const match = (v, re, fallback = '') => (typeof v === 'string' && re.test(v) ? v : fallback);

/** Version order: 1.9.0 < 1.10.0. */
export function newer(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** The report's findings, with everything that isn't a known shape dropped. */
export function cleanReport(body) {
  const auto = body?.auto;
  if (!auto || !Array.isArray(auto.findings)) return [];
  const page = match(body.page, /^[a-z]{1,20}$/, 'dashboard');
  const version = match(body.version, /^\d{1,3}\.\d{1,3}\.\d{1,3}$/, '0.0.0');
  const style = match(auto.style, /^[a-z]{1,10}$/);
  const mode = match(auto.mode, /^(light|dark)$/);
  const screen = match(auto.screen, /^\d{2,5}x\d{2,5}$/);
  const out = [];
  for (const f of auto.findings.slice(0, 10)) {
    if (!CHECKS.includes(f?.check)) continue;
    const target = match(f.target, /^[A-Za-z0-9_.:>@$<()\- ]{1,240}$/);
    if (!target) continue;
    out.push({
      // Line and column numbers move with every build; the rest of the place doesn't.
      sig: `${f.check}|${f.check === 'under-clock' ? 'app' : page}|${target.replace(/(-[A-Za-z0-9_-]{8})?\.js:\d+:\d+/g, '.js')}`,
      check: f.check, page, target, version,
      facts: { style, mode, screen, w: num(f.w), h: num(f.h), over: num(f.over) },
    });
  }
  return out;
}

export function fixOf(sig, list = FIXED_BUGS) {
  return list.find((b) => b.sig === sig);
}

/** Adds a report to the log, grouping repeats. Returns how many findings it kept. */
export async function recordBugs(db, body, now = Date.now(), fixes = FIXED_BUGS, { trusted = false } = {}) {
  const findings = cleanReport(body);
  if (!findings.length) return 0;
  await ensureSchema(db);
  // A crash's own words, for the owner to read in the panel only.
  const note = findings[0].check === 'crash' || findings[0].check === 'stuck-screen' ? String(body.message ?? '').slice(0, 1900) : null;
  for (const f of findings) {
    const row = await db.prepare('SELECT status, fixed_version FROM bug_log WHERE sig = ?1').bind(f.sig).first();
    if (!row) {
      const n = await db.prepare('SELECT COUNT(*) AS n FROM bug_log').first();
      if ((n?.n ?? 0) >= MAX_ROWS) continue;
      await db.prepare(`INSERT INTO bug_log (sig, check_id, page, target, facts, note, version, first_seen, last_seen, count)
                        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9) ON CONFLICT(sig) DO NOTHING`)
        .bind(f.sig, f.check, f.page, f.target, JSON.stringify(f.facts), note, f.version, now, trusted ? 2 : 1).run();
      continue;
    }
    // Back in a version newer than the one that fixed it: open again.
    const fixedIn = fixOf(f.sig, fixes)?.version ?? row.fixed_version;
    const back = row.status !== 'ignored' && fixedIn && !newer(fixedIn, f.version);
    await db.prepare(`UPDATE bug_log SET count = count + 1, last_seen = ?2, version = ?3, facts = ?4, note = COALESCE(?5, note),
                      status = CASE WHEN ?6 = 1 THEN 'new' ELSE status END,
                      fired_at = CASE WHEN ?6 = 1 AND status = 'fixed' THEN NULL ELSE fired_at END
                      WHERE sig = ?1`)
      .bind(f.sig, now, f.version, JSON.stringify(f.facts), note, back ? 1 : 0).run();
  }
  return findings.length;
}

/** What the log shows: fixedBugs.js wins over the stored state until a newer version reports it. */
export function statusOf(row, fixes = FIXED_BUGS) {
  const fix = fixOf(row.sig, fixes);
  if (fix?.ignore) return { status: 'ignored', fixedIn: null };
  if (row.status === 'ignored') return { status: 'ignored', fixedIn: null };
  const fixedIn = fix?.version ?? row.fixed_version ?? null;
  if (fixedIn && (row.status === 'fixed' || newer(fixedIn, row.version))) return { status: 'fixed', fixedIn };
  if (fixedIn) return { status: row.fired_at ? 'fixing' : 'new', fixedIn }; // came back
  return { status: row.status, fixedIn: null };
}

async function config(db) {
  await ensureSchema(db);
  const { results } = await db.prepare('SELECT key, value FROM bug_config').all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

async function setConfig(db, key, value) {
  await db.prepare('INSERT INTO bug_config (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2')
    .bind(key, String(value)).run();
}

/** Problems ready to go to Claude: new, seen enough, or given to a run days ago and still happening. */
async function waiting(db, now, fixes) {
  const { results } = await db.prepare(`SELECT * FROM bug_log WHERE status = 'new' OR (status = 'fixing' AND fired_at < ?1 AND last_seen > fired_at + ?2)
                                        ORDER BY first_seen LIMIT 100`).bind(now - RETRY_MS, DAY).all();
  return results.filter((r) => statusOf(r, fixes).status !== 'fixed' && statusOf(r, fixes).status !== 'ignored'
    && (!NEEDS_TWO.has(r.check_id) || r.count >= 2));
}

/** The message Claude gets. Only checked fields: no free text from anyone's device. */
export function fireText(rows) {
  return rows.map((r, i) => {
    const f = JSON.parse(r.facts);
    return `${i + 1}. sig=${JSON.stringify(r.sig)} check=${r.check_id} page=${r.page} version=${r.version} seen=${r.count} ` +
      `screen=${f.screen} style=${f.style} mode=${f.mode} box=${f.w}x${f.h} over=${f.over} element=${JSON.stringify(r.target)}`;
  }).join('\n');
}

async function fire(cfg, text, fetcher) {
  const res = await fetcher(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json().catch(() => ({}))).claude_code_session_url ?? null;
}

/** AgentOS's door for apps (the same address and key the assistant uses), if the app has them. */
async function toAgentOS(env, text, sigs, fetcher) {
  if (!serverReady(env)) return null;
  try {
    const res = await fetcher(`${serverRoute(env).base}/v1/app-bugs`, {
      method: 'POST',
      headers: serverRoute(env).headers,
      body: JSON.stringify({ app: 'financeos', text, sigs }),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const out = await res.json().catch(() => null);
    if (out?.received !== true) return null;
    return { url: /^https:\/\/claude\.ai\/[\w/?=.-]{1,200}$/.test(out.url ?? '') ? out.url : null };
  } catch {
    return null;
  }
}

/**
 * Sends what's waiting to Claude, if today's limit allows: through AgentOS when it takes it,
 * otherwise through the task's API trigger when that's connected. Called as reports arrive.
 * The place in today's limit is taken first, in one statement, so two reports at once can't both fire.
 */
export async function fireIfDue(db, now = Date.now(), fetcher = fetch, fixes = FIXED_BUGS, env = {}) {
  const cfg = await config(db);
  const routine = Boolean(cfg.url && cfg.token);
  if (!routine && !serverReady(env)) return { sent: 0, why: 'not_connected' };
  const rows = (await waiting(db, now, fixes)).slice(0, PER_FIRE);
  if (!rows.length) return { sent: 0, why: 'nothing' };
  await db.prepare('DELETE FROM bug_fires WHERE at < ?1').bind(now - 2 * DAY).run();
  const taken = await db.prepare('INSERT INTO bug_fires (at) SELECT ?1 WHERE (SELECT COUNT(*) FROM bug_fires WHERE at > ?2) < ?3')
    .bind(now, now - DAY, FIRES_PER_DAY).run();
  if (!taken.meta?.changes) return { sent: 0, why: 'limit' };

  const text = fireText(rows);
  let got = await toAgentOS(env, text, rows.map((r) => r.sig), fetcher);
  let via = 'agentos';
  if (!got && routine) {
    via = 'task';
    try {
      got = { url: await fire(cfg, text, fetcher) };
    } catch (e) {
      await setConfig(db, 'error', String(e.message).slice(0, 100));
      return { sent: 0, why: 'failed' };
    }
  }
  if (!got) {
    // Nothing on the other side to take it yet: that doesn't use up the day's limit.
    await db.prepare('DELETE FROM bug_fires WHERE at = ?1').bind(now).run();
    return { sent: 0, why: 'not_connected' };
  }
  await db.batch(rows.map((r) => db.prepare(`UPDATE bug_log SET status = 'fixing', fired_at = ?2, session_url = ?3 WHERE sig = ?1`)
    .bind(r.sig, now, got.url)));
  await setConfig(db, 'error', '');
  await setConfig(db, 'via', via);
  return { sent: rows.length, url: got.url };
}

const sha256 = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map((b) => b.toString(16).padStart(2, '0')).join('');

/** The Mac mini's tester: its key's fingerprint is put in the log's settings by the mini itself. */
export async function isTester(db, key) {
  if (!/^[a-f0-9]{64}$/.test(key ?? '')) return false;
  const cfg = await config(db);
  return Boolean(cfg.tester) && cfg.tester === await sha256(key);
}

export async function testerRan(db, now = Date.now()) {
  await ensureSchema(db);
  await setConfig(db, 'tested_at', now);
}

export async function connectFixer(db, url, token) {
  const u = String(url ?? '').trim();
  const t = String(token ?? '').trim();
  if (!FIRE_URL.test(u) || !FIRE_TOKEN.test(t)) return false;
  await ensureSchema(db);
  await setConfig(db, 'url', u);
  await setConfig(db, 'token', t);
  await setConfig(db, 'error', '');
  return true;
}

export async function disconnectFixer(db) {
  await ensureSchema(db);
  await db.prepare('DELETE FROM bug_config').run();
}

/** A made-up message that proves the connection without starting any work. Not counted in the log. */
export async function testFixer(db, fetcher = fetch) {
  const cfg = await config(db);
  if (!cfg.url || !cfg.token) return { ok: false };
  try {
    return { ok: true, url: await fire(cfg, 'test=1 This is a connection test from FinanceOS. Reply that it arrived, then stop.', fetcher) };
  } catch (e) {
    await setConfig(db, 'error', String(e.message).slice(0, 100));
    return { ok: false };
  }
}

export async function setBugStatus(db, sig, status, version) {
  if (!['new', 'fixed', 'ignored'].includes(status) || typeof sig !== 'string') return false;
  await ensureSchema(db);
  const fixedIn = status === 'fixed' ? match(version, /^\d{1,3}\.\d{1,3}\.\d{1,3}$/, null) : null;
  await db.prepare('UPDATE bug_log SET status = ?2, fixed_version = ?3, fired_at = NULL WHERE sig = ?1').bind(sig, status, fixedIn).run();
  return true;
}

/** The bug log for the admin panel. The token is never returned. */
export async function bugOverview(db, fixes = FIXED_BUGS) {
  const cfg = await config(db);
  const { results } = await db.prepare('SELECT * FROM bug_log ORDER BY last_seen DESC LIMIT ?1').bind(MAX_ROWS).all();
  return {
    connected: Boolean(cfg.url && cfg.token),
    via: cfg.via || '',
    testedAt: Number(cfg.tested_at) || null,
    error: cfg.error || '',
    perDay: FIRES_PER_DAY,
    bugs: results.map((r) => ({
      sig: r.sig, check: r.check_id, page: r.page, target: r.target, facts: JSON.parse(r.facts), note: r.note,
      version: r.version, count: r.count, first_seen: r.first_seen, last_seen: r.last_seen, session_url: r.session_url,
      ...statusOf(r, fixes),
    })),
  };
}

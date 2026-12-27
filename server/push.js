/**
 * Reminders that reach a phone when FinanceOS is closed (Web Push). See docs/REMINDERS.md.
 *
 * - Each device that turns reminders on stores its push subscription here (D1
 *   `push_subscriptions`), with its time zone so "9 AM" means the person's 9 AM.
 * - A small Worker (workers/reminders) calls /api/reminders-run every 30 minutes. For each
 *   account with a device, this reads the synced data (the same Supabase row the app loads),
 *   asks remindersToPush (src/utils/pushReminders.js) what's due, sends it to every device and
 *   records it in `push_sent` so nothing is sent twice.
 * - Messages are encrypted for the device (server/webpush.js); the push service never sees them.
 */
import { INITIAL_STATE, reducer } from '../src/context/financeState.js';
import { remindersToPush } from '../src/utils/pushReminders.js';
import { sendPush, validSubscription, vapidFrom } from './webpush.js';
import { countTraffic, supabaseUse } from './supabaseUse.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    tz TEXT,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    fails INTEGER NOT NULL DEFAULT 0
  )`,
  'CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id)',
  `CREATE TABLE IF NOT EXISTS push_sent (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, key)
  )`,
];

const ready = new WeakSet();
export async function ensurePushSchema(db) {
  if (ready.has(db)) return;
  for (const sql of SCHEMA) await db.prepare(sql).run();
  ready.add(db);
}

const MAX_DEVICES = 10; // per account
const MAX_FAILS = 8; // a device that fails this many runs in a row is dropped
const KEEP_SENT_MS = 60 * 86400000;
const MAX_ACCOUNTS_PER_RUN = 200;

/** A time zone name the runtime knows, else null. */
export function cleanTz(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** Saves (or refreshes) this device's subscription for the account. Returns an error code or null. */
export async function saveSubscription(db, userId, sub, tz, now = Date.now()) {
  if (!validSubscription(sub)) return 'bad_subscription';
  await ensurePushSchema(db);
  await db.prepare(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, tz, created_at, seen_at, fails)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, 0)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = ?2, p256dh = ?3, auth = ?4, tz = ?5, seen_at = ?6, fails = 0`,
  ).bind(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, cleanTz(tz) || 'UTC', now).run();
  // Keep the newest few devices per account.
  await db.prepare(
    `DELETE FROM push_subscriptions WHERE user_id = ?1 AND endpoint NOT IN
     (SELECT endpoint FROM push_subscriptions WHERE user_id = ?1 ORDER BY seen_at DESC LIMIT ?2)`,
  ).bind(userId, MAX_DEVICES).run();
  return null;
}

/** Forgets a device (only if it belongs to this account). */
export async function removeSubscription(db, userId, endpoint) {
  await ensurePushSchema(db);
  await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1 AND user_id = ?2').bind(String(endpoint || ''), userId).run();
}

/** Is this device's subscription stored for this account? */
export async function hasSubscription(db, userId, endpoint) {
  await ensurePushSchema(db);
  const row = await db.prepare('SELECT 1 AS ok FROM push_subscriptions WHERE endpoint = ?1 AND user_id = ?2').bind(String(endpoint || ''), userId).first();
  return Boolean(row);
}

/** Everything about an account's devices goes when the account does (server/account.js). */
export async function deletePushData(db, userId) {
  await ensurePushSchema(db);
  await db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1').bind(userId).run();
  await db.prepare('DELETE FROM push_sent WHERE user_id = ?1').bind(userId).run();
}

const asSub = (row) => ({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } });

/** Sends one message to every device of a list; forgets the ones that are gone. Returns how many got it. */
async function deliver(db, rows, message, vapid, fetchImpl) {
  let delivered = 0;
  for (const row of rows) {
    const r = await sendPush(asSub(row), message, vapid, { fetchImpl });
    if (r.ok) {
      delivered += 1;
      if (row.fails) await db.prepare('UPDATE push_subscriptions SET fails = 0 WHERE endpoint = ?1').bind(row.endpoint).run();
    } else if (r.gone || (row.fails || 0) + 1 >= MAX_FAILS) {
      await db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1').bind(row.endpoint).run();
    } else {
      await db.prepare('UPDATE push_subscriptions SET fails = fails + 1 WHERE endpoint = ?1').bind(row.endpoint).run();
    }
  }
  return delivered;
}

/** "Reminders are on" to this account's devices (or just one), right away. */
export async function sendTest(env, userId, endpoint, { fetchImpl = fetch } = {}) {
  const vapid = vapidFrom(env);
  if (!vapid) return { error: 'not_configured' };
  await ensurePushSchema(env.USAGE_DB);
  const { results = [] } = await env.USAGE_DB.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?1').bind(userId).all();
  const rows = endpoint ? results.filter((r) => r.endpoint === endpoint) : results;
  if (!rows.length) return { error: 'no_device' };
  const delivered = await deliver(env.USAGE_DB, rows, {
    title: 'Reminders are on',
    body: 'Bills, debt payments and paydays will show up here, even when FinanceOS is closed.',
    tag: 'reminders-test',
    url: '/#/settings',
  }, vapid, fetchImpl);
  return delivered ? { ok: true, delivered } : { error: 'send_failed' };
}

/** A message to one account's devices, if they turned reminders on. Returns how many got it. */
export async function notifyUser(env, userId, message, { fetchImpl = fetch } = {}) {
  const vapid = vapidFrom(env);
  if (!vapid) return 0;
  await ensurePushSchema(env.USAGE_DB);
  const { results = [] } = await env.USAGE_DB.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?1').bind(userId).all();
  return deliver(env.USAGE_DB, results, message, vapid, fetchImpl);
}

/** A message to the owner's own devices, if they turned reminders on. */
export async function notifyOwner(env, message, { fetchImpl = fetch } = {}) {
  const vapid = vapidFrom(env);
  const db = env.USAGE_DB;
  if (!vapid || !db) return 0;
  await ensurePushSchema(db);
  const { results = [] } = await db.prepare(
    `SELECT s.* FROM push_subscriptions s JOIN users u ON u.id = s.user_id
     WHERE u.role = 'admin' OR lower(u.email) = ?1`,
  ).bind(String(env.ADMIN_EMAIL || '').trim().toLowerCase()).all();
  return deliver(db, results, message, vapid, fetchImpl);
}

const CACHE_SCHEMA = 'CREATE TABLE IF NOT EXISTS push_cache (session_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, data TEXT NOT NULL)';
const CACHE_MAX_CHARS = 1_800_000; // a D1 row holds 2 MB

const supabaseGet = async (env, query, fetchImpl) => {
  const res = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/sessions?${query}`, {
    headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}` },
  });
  if (!res.ok) throw new Error(`supabase ${res.status}`);
  const text = await res.text();
  await countTraffic(env.USAGE_DB, text.length);
  return JSON.parse(text);
};

/**
 * The account's synced data, as the app sees it after loading. null when there's none.
 * Supabase only sends it when it changed since the copy kept in `push_cache`, so a run that finds
 * nothing new downloads almost nothing. With `stop` (traffic nearly used up) the copy is used as is.
 */
export async function loadState(env, sessionId, fetchImpl, { stop = false } = {}) {
  const db = env.USAGE_DB;
  await db.prepare(CACHE_SCHEMA).run();
  const cached = await db.prepare('SELECT updated_at, data FROM push_cache WHERE session_id = ?1').bind(sessionId).first();
  let text = cached?.data;
  if (!(stop && cached)) {
    const newer = cached ? `&updated_at=neq.${cached.updated_at}` : '';
    const [row] = await supabaseGet(env, `session_id=eq.${encodeURIComponent(sessionId)}&select=data,updated_at${newer}`, fetchImpl);
    if (row?.data) {
      text = JSON.stringify(row.data);
      if (Number.isInteger(row.updated_at) && text.length <= CACHE_MAX_CHARS) {
        await db.prepare('INSERT OR REPLACE INTO push_cache (session_id, updated_at, data) VALUES (?1, ?2, ?3)')
          .bind(sessionId, row.updated_at, text).run();
      }
    }
  }
  return text ? reducer(INITIAL_STATE, { type: 'HYDRATE', payload: JSON.parse(text) }) : null;
}

/**
 * Once a day (the 12:00 UTC run): a small real query, so the free Supabase project is never paused
 * even with no reminder devices, and a note to the owner once a month if a limit is getting close.
 */
async function dailyCare(env, now, fetchImpl) {
  if (now.getUTCHours() !== 12 || now.getUTCMinutes() >= 30) return;
  const db = env.USAGE_DB;
  try {
    if (env.SUPABASE_URL && env.SUPABASE_KEY) await supabaseGet(env, 'select=session_id&limit=1', fetchImpl);
    if ((await supabaseUse(db, now)).level === 'ok') return;
    const key = `supabase-${now.toISOString().slice(0, 7)}`;
    if (await db.prepare("SELECT key FROM push_sent WHERE user_id = 'owner' AND key = ?1").bind(key).first()) return;
    const delivered = await notifyOwner(env, {
      title: 'Supabase free plan is filling up',
      body: 'Over 70% of a limit is used. Open Admin to see which.',
      tag: key,
      url: '/#/admin',
    }, { fetchImpl });
    if (delivered) await db.prepare("INSERT OR IGNORE INTO push_sent (user_id, key, sent_at) VALUES ('owner', ?1, ?2)").bind(key, now.getTime()).run();
  } catch (err) {
    console.error('reminders: daily care failed', String(err?.message || err).slice(0, 120));
  }
}

/**
 * One reminder run (every 30 minutes, from workers/reminders). Returns counts for the log.
 * `load(sessionId)` is replaceable in tests.
 */
export async function runReminders(env, { now = new Date(), fetchImpl = fetch, load } = {}) {
  const vapid = vapidFrom(env);
  if (!vapid) return { error: 'not_configured' };
  const db = env.USAGE_DB;
  await ensurePushSchema(db);
  if (!load && (!env.SUPABASE_URL || !env.SUPABASE_KEY)) return { error: 'not_configured' };

  await dailyCare(env, now, fetchImpl);
  const stop = !load && (await supabaseUse(db, now)).level === 'stop';
  const loadFor = load || ((sessionId) => loadState(env, sessionId, fetchImpl, { stop }));

  await db.prepare('DELETE FROM push_sent WHERE sent_at < ?1').bind(now.getTime() - KEEP_SENT_MS).run();
  const { results = [] } = await db.prepare(
    `SELECT s.*, u.session_id FROM push_subscriptions s JOIN users u ON u.id = s.user_id
     ORDER BY s.user_id, s.seen_at DESC`,
  ).all();

  const byUser = new Map();
  for (const row of results) {
    if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
    byUser.get(row.user_id).push(row);
  }

  const out = { accounts: 0, messages: 0, delivered: 0, errors: 0 };
  for (const [userId, rows] of [...byUser].slice(0, MAX_ACCOUNTS_PER_RUN)) {
    out.accounts += 1;
    try {
      if (!rows[0].session_id) continue;
      const state = await loadFor(rows[0].session_id);
      if (!state) continue;
      const sentRows = await db.prepare('SELECT key FROM push_sent WHERE user_id = ?1').bind(userId).all();
      const sent = new Set((sentRows.results || []).map((r) => r.key));
      // The newest device's time zone is where the person is now.
      const plan = remindersToPush(state, { now, tz: rows[0].tz, sent });
      if (!plan.messages.length) continue;
      let delivered = 0;
      for (const message of plan.messages) {
        out.messages += 1;
        delivered += await deliver(db, rows, message, vapid, fetchImpl);
      }
      out.delivered += delivered;
      // Only remembered once a device got it, so a push service hiccup is tried again next run.
      if (delivered) {
        for (const key of plan.keys) {
          await db.prepare('INSERT OR IGNORE INTO push_sent (user_id, key, sent_at) VALUES (?1, ?2, ?3)').bind(userId, key, now.getTime()).run();
        }
      }
    } catch (err) {
      out.errors += 1;
      console.error('reminders: account failed', String(err?.message || err).slice(0, 120)); // never the data
    }
  }
  return out;
}

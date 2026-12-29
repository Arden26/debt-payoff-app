/**
 * Sends the owner's upcoming bills to the screen by the door (docs/DOOR_SCREEN.md). Owner only,
 * and off until DOOR_SCREEN_URL (wrangler.toml, production) names the receiver.
 *
 * The secret that signs each POST is made here and stays in D1 (`door_screen`). The receiver only
 * ever gets its SHA-256 (`secret_hash`), which is safe to read out and pass on. Never log the
 * secret or the report.
 */
import { INITIAL_STATE, reducer, refreshDerived } from '../src/context/financeState.js';
import { doorScreenReport } from '../src/utils/doorScreen.js';
import { localNow } from '../src/utils/pushReminders.js';
import { hashToken, randomToken } from './auth.js';
import { ensurePushSchema, loadState } from './push.js';
import { supabaseUse } from './supabaseUse.js';

export const DEFAULT_TZ = 'America/Los_Angeles';
const RESEND_MS = 20 * 3600000; // at least once a day, even if nothing changed

const SCHEMA = `CREATE TABLE IF NOT EXISTS door_screen (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  secret TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  sent_hash TEXT,
  sent_at INTEGER,
  last_status INTEGER
)`;

async function row(db) {
  await db.prepare(SCHEMA).run();
  const read = () => db.prepare('SELECT * FROM door_screen WHERE id = 1').first();
  const found = await read();
  if (found) {
    // Added after the table was first made.
    if (!('last_status' in found)) await db.prepare('ALTER TABLE door_screen ADD COLUMN last_status INTEGER').run();
    return found;
  }
  const secret = randomToken();
  await db.prepare('INSERT OR IGNORE INTO door_screen (id, secret, secret_hash) VALUES (1, ?1, ?2)')
    .bind(secret, await hashToken(secret)).run();
  return read();
}

/** The one account whose bills go to the screen. */
async function owner(env) {
  return env.USAGE_DB.prepare(
    `SELECT id, session_id FROM users WHERE role = 'admin' OR lower(email) = ?1
     ORDER BY (lower(email) = ?1) DESC, created_at LIMIT 1`,
  ).bind(String(env.ADMIN_EMAIL || '').trim().toLowerCase()).first();
}

const receiver = (env) => (String(env.DOOR_SCREEN_URL || '').startsWith('https://') ? env.DOOR_SCREEN_URL : null);

/**
 * Sends the report if it changed, or a day has passed. `data` is the just-saved copy (from
 * /api/save); without it the synced copy is read. Returns what happened, never any figures.
 */
export async function sendDoorScreen(env, { data, userId, now = new Date(), fetchImpl = fetch } = {}) {
  const db = env.USAGE_DB;
  if (!db) return 'off';
  const saved = await row(db); // made even while off, so its hash can be handed over first
  const url = receiver(env);
  if (!url) return 'off';
  const who = await owner(env);
  if (!who || (userId && userId !== who.id)) return 'not_owner';

  let state;
  if (data) state = reducer(INITIAL_STATE, { type: 'HYDRATE', payload: data });
  else {
    if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return 'off';
    state = await loadState(env, who.session_id, fetchImpl, { stop: (await supabaseUse(db, now)).level === 'stop' });
  }
  if (!state) return 'no_data';

  await ensurePushSchema(db);
  const device = await db.prepare('SELECT tz FROM push_subscriptions WHERE user_id = ?1 ORDER BY seen_at DESC LIMIT 1').bind(who.id).first();
  const timezone = device?.tz && device.tz !== 'UTC' ? device.tz : DEFAULT_TZ;
  const { date } = localNow(now, timezone);
  const report = doorScreenReport(refreshDerived(state, new Date(`${date}T12:00:00`)), { today: date, timezone, now });

  const { generated_at: _at, data_updated_at: _updated, ...content } = report;
  const fingerprint = await hashToken(JSON.stringify(content));
  if (fingerprint === saved.sent_hash && now.getTime() - saved.sent_at < RESEND_MS) return 'unchanged';

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saved.secret}` },
    body: JSON.stringify(report),
    redirect: 'manual', // the secret goes to this address only
    signal: AbortSignal.timeout(10000),
  });
  // The receiver's answer, kept so a failure can be looked up (the code only).
  await db.prepare('UPDATE door_screen SET last_status = ?1 WHERE id = 1').bind(res.status).run();
  if (!res.ok) return `failed_${res.status}`; // tried again at the next run
  await db.prepare('UPDATE door_screen SET sent_hash = ?1, sent_at = ?2 WHERE id = 1').bind(fingerprint, now.getTime()).run();
  return 'sent';
}

/** sendDoorScreen that never throws: the screen must not break a save or the reminders. */
export async function tryDoorScreen(env, options) {
  try {
    return await sendDoorScreen(env, options);
  } catch (err) {
    console.error('door screen failed', String(err?.name || 'error'));
    return 'error';
  }
}

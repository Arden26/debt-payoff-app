/**
 * Where the Claude connector reads and writes data. Every function here takes the account that
 * the verified OAuth token belongs to; nothing takes an id from a tool's arguments.
 *
 * - The account: `users` in D1, looked up by the token's user id, and only if that id is in
 *   MCP_ALLOWED_USER_IDS.
 * - Its money data: the one Supabase `sessions` row whose session_id is that account's, through
 *   the app's own /api/load and /api/save with a one-minute token for that account
 *   (server/connector.js). With SUPABASE_URL set here, straight from Supabase instead.
 * - Writes only land if the row still holds the copy that was read (data.updatedAt), the same
 *   rule as the app's own saves, so a change on a phone is never overwritten. On a clash the
 *   write is worked out again on the newer copy.
 * - Every write leaves a row in `mcp_audit` (D1): tool, record id, before, after, time, source.
 */
import { INITIAL_STATE, reducer, stampedReducer } from '../../../src/context/financeState.js';
import { hasBackupToday, saveBackup } from '../../../server/backups.js';
import { createDataToken } from '../../../server/connector.js';
import { scopedSupabaseToken } from './supabaseJwt.js';

// ── Who may connect ───────────────────────────────────────────────────────────

/** The user ids in MCP_ALLOWED_USER_IDS (commas or spaces between them). */
export function allowedUserIds(env) {
  return new Set(String(env.MCP_ALLOWED_USER_IDS || '').split(/[\s,]+/).filter(Boolean));
}

export const isAllowed = (env, userId) => typeof userId === 'string' && userId !== '' && allowedUserIds(env).has(userId);

/**
 * The account for a verified token's user id: { userId, sessionId }, or null when the id isn't
 * allowed (any more) or the account is gone.
 */
export async function accountFor(env, userId) {
  if (!isAllowed(env, userId) || !env.USAGE_DB) return null;
  const row = await env.USAGE_DB.prepare('SELECT id, session_id FROM users WHERE id = ?1').bind(userId).first();
  if (!row?.session_id) return null;
  return { userId: row.id, sessionId: row.session_id };
}

// ── The app's /api/load and /api/save ─────────────────────────────────────────

async function appCall(env, account, path, init = {}) {
  if (!env.APP_URL || !env.USAGE_DB) throw new StoreError('not_configured');
  let res;
  try {
    res = await fetch(new URL(path, env.APP_URL), {
      ...init,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', Authorization: await createDataToken(env.USAGE_DB, account.userId) },
    });
  } catch {
    throw new StoreError('db');
  }
  if (res.status === 409) return { conflict: true };
  if (!res.ok) throw new StoreError('db');
  return res.json();
}

// ── Supabase ──────────────────────────────────────────────────────────────────

export class StoreError extends Error {}

/**
 * Headers for one request about this account's row. With SUPABASE_JWT_SECRET and
 * SUPABASE_ANON_KEY set, the request carries a token that names this account's row, and
 * Postgres row-level security only lets it see that row (README: "Row-level security").
 * Otherwise it uses the server key, like the app.
 */
async function headersFor(env, account) {
  if (!env.SUPABASE_URL) throw new StoreError('not_configured');
  if (env.SUPABASE_JWT_SECRET && env.SUPABASE_ANON_KEY) {
    const token = await scopedSupabaseToken(env.SUPABASE_JWT_SECRET, account);
    return { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  }
  if (!env.SUPABASE_KEY) throw new StoreError('not_configured');
  return { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}`, 'Content-Type': 'application/json' };
}

const rowFilter = (account) => `session_id=eq.${encodeURIComponent(account.sessionId)}`;

async function call(env, path, init) {
  let res;
  try {
    res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, init);
  } catch {
    throw new StoreError('db');
  }
  if (!res.ok) throw new StoreError(res.status === 409 ? 'conflict' : 'db');
  return res;
}

/** This account's saved data, or null when it has none yet. */
export async function loadData(env, account) {
  if (!env.SUPABASE_URL) return (await appCall(env, account, '/api/load')).data ?? null;
  const headers = await headersFor(env, account);
  const res = await call(env, `sessions?${rowFilter(account)}&select=data`, { headers });
  const rows = await res.json();
  return Array.isArray(rows) && rows.length ? rows[0].data ?? null : null;
}

/**
 * Save `next` over `prev` (what loadData returned). Returns false when the row changed in
 * between, so nothing was written.
 */
export async function saveData(env, account, prev, next) {
  if (!env.SUPABASE_URL) {
    const out = await appCall(env, account, '/api/save', { method: 'POST', body: JSON.stringify({ data: next, baseAt: prev?.updatedAt ?? null }) });
    return !out.conflict;
  }
  const headers = await headersFor(env, account);
  const row = { data: next, updated_at: Math.floor(Date.now() / 1000) };
  if (!prev) {
    // No row yet: insert, and a row created in the meantime makes this fail (409).
    try {
      await call(env, 'sessions', { method: 'POST', headers, body: JSON.stringify({ session_id: account.sessionId, ...row }) });
      return true;
    } catch (err) {
      if (err.message === 'conflict') return false;
      throw err;
    }
  }
  const at = prev.updatedAt;
  const same = Number.isFinite(at) ? `data->>updatedAt=eq.${at}` : 'data->>updatedAt=is.null';
  const res = await call(env, `sessions?${rowFilter(account)}&${same}`, {
    method: 'PATCH',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(row),
  });
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

// ── Reading and changing data the app's way ───────────────────────────────────

/** Saved data as the app sees it after opening (lists checked, past payments linked). */
export const hydrate = (data) => (data ? reducer(INITIAL_STATE, { type: 'HYDRATE', payload: data }) : { ...INITIAL_STATE });

/** One change through the app's reducer: derived figures refreshed and updatedAt stamped. */
export function apply(state, action) {
  const next = stampedReducer(state, action);
  // Two changes in the same millisecond would look like no change to the conditional save.
  if (next !== state && next.updatedAt === state.updatedAt) return { ...next, updatedAt: next.updatedAt + 1 };
  return next;
}

export async function readState(env, account) {
  return hydrate(await loadData(env, account));
}

/**
 * Work out a change on the latest data and save it. `change(state)` returns
 * { state, result, audit: [{ record_id, before, after }] } or { error }. Tried again on the
 * newer copy if another device saved in between.
 */
export async function mutate(env, account, tool, change, { tries = 4 } = {}) {
  for (let i = 0; i < tries; i++) {
    const data = await loadData(env, account);
    const state = hydrate(data);
    const out = change(state);
    if (out.error || out.state === state || !out.state) return out;
    if (data) await backupOnce(env, account, data);
    if (await saveData(env, account, data, out.state)) {
      try {
        await writeAudit(env, account, tool, out.audit || []);
      } catch {
        console.error('mcp: audit write failed', tool); // never the data itself
      }
      return out;
    }
  }
  throw new StoreError('busy');
}

/** Like the app's saves: the first change of the day keeps a backup of what it replaces. */
async function backupOnce(env, account, data) {
  const db = env.USAGE_DB;
  if (!db) return;
  try {
    if (!(await hasBackupToday(db, account.sessionId))) await saveBackup(db, account.sessionId, data);
  } catch { /* a backup never blocks the change */ }
}

// ── Audit log ─────────────────────────────────────────────────────────────────

export const AUDIT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS mcp_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    record_id TEXT,
    before_json TEXT,
    after_json TEXT,
    at INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'mcp'
  )`,
  'CREATE INDEX IF NOT EXISTS mcp_audit_user ON mcp_audit (user_id, at)',
];

const auditReady = new WeakSet();
async function ensureAudit(db) {
  if (auditReady.has(db)) return;
  await db.batch(AUDIT_SCHEMA.map((sql) => db.prepare(sql)));
  auditReady.add(db);
}

export async function writeAudit(env, account, tool, entries, now = Date.now()) {
  const db = env.USAGE_DB;
  if (!db || !entries.length) return;
  await ensureAudit(db);
  const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));
  await db.batch(entries.map((e) => db
    .prepare('INSERT INTO mcp_audit (user_id, tool, record_id, before_json, after_json, at, source) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
    .bind(account.userId, tool, e.record_id ?? null, json(e.before), json(e.after), now, 'mcp')));
}

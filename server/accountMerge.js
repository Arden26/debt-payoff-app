/**
 * Combining two accounts of the same person: they pick the one to keep, the other's data is
 * merged in (src/utils/accountMerge.js) and the other account is closed.
 *
 * Built so no step can lose data:
 * - Both accounts' data is copied into account_merge_copies before anything changes, and the
 *   closed account's own row in Supabase is never written to.
 * - The kept account's data is only replaced if it's still the copy the person was shown.
 * - If it stops half way, nothing is closed yet, and doing it again gives the same result.
 * - For 30 days "Undo" brings both accounts back as they were. After that the closed one is
 *   deleted, the next time the kept account opens Settings.
 */
import { isOwner, parseLogin, verifyPassword } from './auth.js';
import { deleteAccount } from './account.js';
import { gunzipJson, gzipJson, saveBackup } from './backups.js';
import { cloudStore, whereSpace } from './cloudStore.js';
import { ensureConnectorSchema } from './connector.js';
import { ensureRecoverySchema } from './recovery.js';
import { deletePushData } from './push.js';
import { ensureTrailheadSchema } from './trailhead.js';
import { countItems, mergeAccounts } from '../src/utils/accountMerge.js';

export const UNDO_DAYS = 30;
const UNDO_MS = UNDO_DAYS * 86400000;
const MAX_BYTES = 4 * 1024 * 1024; // the same limit as a save
/** Stands in for a closed account's password. No password can match it. */
export const CLOSED = 'merged';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS account_merges (
    id TEXT PRIMARY KEY,
    kept_id TEXT NOT NULL,
    closed_id TEXT NOT NULL,
    closed_name TEXT NOT NULL,
    closed_pw TEXT NOT NULL,
    closed_code TEXT,
    link_user TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS account_merges_kept ON account_merges (kept_id)',
  `CREATE TABLE IF NOT EXISTS account_merge_copies (
    merge_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    data BLOB NOT NULL,
    PRIMARY KEY (merge_id, user_id)
  )`,
];
const ready = new WeakSet();
export async function ensureMergeSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

const getUser = (db, id) => db.prepare('SELECT id, email, username, role, session_id, pw, created_at FROM users WHERE id = ?1').bind(id).first();
const nameOf = (u) => (u.username ? `@${u.username}` : u.email);
const store = (env) => cloudStore(env.SUPABASE_URL, env.SUPABASE_KEY, env.USAGE_DB);
const versionOf = (data) => data?.updatedAt ?? null;

async function loadBoth(env, ids) {
  const db = env.USAGE_DB;
  const users = await Promise.all(ids.map((id) => getUser(db, id)));
  if (users.some((u) => !u || u.pw === CLOSED)) return null;
  const rows = await Promise.all(users.map((u) => store(env).current(whereSpace(u.session_id))));
  return users.map((user, i) => ({ user, hasRow: Boolean(rows[i]), data: rows[i]?.data ?? null }));
}

const pick = (both, keepId) => {
  const kept = both.find((x) => x.user.id === keepId);
  return kept ? { kept, closed: both.find((x) => x !== kept) } : null;
};
/** The owner's account runs the app, so it's always the one that stays. */
const mustKeep = (env, both) => both.find((x) => isOwner(env, x.user))?.user.id ?? null;

/** What the person is choosing between, and what each choice would do. Changes nothing. */
export async function previewMerge(env, ids, { keepId, choices } = {}) {
  const both = await loadBoth(env, ids);
  if (!both) return { error: 'merge_gone' };
  const forced = mustKeep(env, both);
  const size = (x) => { const c = countItems(x.data); return c.transactions + c.debts + c.bills + c.goals; };
  const fuller = size(both[1]) > size(both[0]) ? both[1] : both[0];
  const keep = forced ?? (ids.includes(keepId) ? keepId : fuller.user.id);
  const { kept, closed } = pick(both, keep);
  const { matches, joined, banks, after } = mergeAccounts(kept.data, closed.data, choices);
  return {
    accounts: both.map((x) => ({ id: x.user.id, name: nameOf(x.user), email: x.user.email, created: x.user.created_at, counts: countItems(x.data) })),
    keepId: keep, forced: Boolean(forced), matches, joined, banks, after,
    seen: Object.fromEntries(both.map((x) => [x.user.id, versionOf(x.data)])),
  };
}

/** Does it. `seen` is what previewMerge showed. Returns { kept } (a users row) or { error }. */
export async function commitMerge(env, ids, { keepId, choices, seen }, now = Date.now()) {
  const db = env.USAGE_DB;
  await ensureMergeSchema(db);
  await ensureTrailheadSchema(db);
  await ensureRecoverySchema(db);
  await ensureConnectorSchema(db);
  const both = await loadBoth(env, ids);
  if (!both) return { error: 'merge_gone' };
  const sides = pick(both, keepId);
  const forced = mustKeep(env, both);
  if (!sides || (forced && forced !== keepId)) return { error: 'merge_owner' };
  if (both.some((x) => versionOf(x.data) !== (seen?.[x.user.id] ?? null))) return { error: 'merge_changed' };
  const { kept, closed } = sides;

  // The kept account can hold one Trailhead. Two would stop the job after the data was written.
  const links = await db.prepare('SELECT COUNT(*) AS n FROM trailhead_links WHERE user_id IN (?1, ?2)').bind(...ids).first();
  if (links.n > 1) return { error: 'merge_links' };

  const { data } = mergeAccounts(kept.data, closed.data, choices);
  data.updatedAt = Math.max(now, (kept.data?.updatedAt || 0) + 1, (closed.data?.updatedAt || 0) + 1);
  if (JSON.stringify(data).length > MAX_BYTES) return { error: 'merge_too_large' };

  // 1. Copies of both, before anything changes.
  const id = crypto.randomUUID();
  const link = await db.prepare('SELECT user_id FROM trailhead_links WHERE user_id IN (?1, ?2)').bind(...ids).first();
  const code = await db.prepare('SELECT code_hash FROM recovery_codes WHERE user_id = ?1').bind(closed.user.id).first();
  const copies = await Promise.all(both.map(async (x) => db.prepare('INSERT INTO account_merge_copies (merge_id, user_id, data) VALUES (?1, ?2, ?3)').bind(id, x.user.id, await gzipJson({ data: x.data }))));
  await db.batch([
    ...copies,
    db.prepare(`INSERT INTO account_merges (id, kept_id, closed_id, closed_name, closed_pw, closed_code, link_user, status, created_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'started', ?8)`)
      .bind(id, kept.user.id, closed.user.id, nameOf(closed.user), closed.user.pw, code?.code_hash ?? null, link?.user_id ?? null, now),
  ]);

  // 2. The merged data, only over the exact copy that was shown.
  if (!(await replace(env, kept, data))) {
    await db.batch([
      db.prepare('DELETE FROM account_merge_copies WHERE merge_id = ?1').bind(id),
      db.prepare('DELETE FROM account_merges WHERE id = ?1').bind(id),
    ]);
    return { error: 'merge_changed' };
  }

  // 3. Close the other account, all at once. Its data stays where it was, for Undo.
  await db.batch([
    db.prepare('UPDATE users SET pw = ?2 WHERE id = ?1').bind(closed.user.id, CLOSED),
    db.prepare('UPDATE trailhead_links SET user_id = ?2 WHERE user_id = ?1').bind(closed.user.id, kept.user.id),
    ...['auth_sessions', 'known_devices', 'recovery_codes', 'agent_apps', 'agent_links', 'agent_data_tokens']
      .map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?1`).bind(closed.user.id)),
    db.prepare("UPDATE account_merges SET status = 'done' WHERE id = ?1").bind(id),
  ]);
  await quietly(() => db.prepare('DELETE FROM password_resets WHERE user_id = ?1').bind(closed.user.id).run());
  await quietly(() => deletePushData(db, closed.user.id)); // its reminders would keep coming
  return { kept: kept.user };
}

const quietly = async (fn) => { try { await fn(); } catch { /* that table may not exist yet */ } };

/** Writes `data` over the copy in `side`, or returns false when the cloud holds a newer one. */
async function replace(env, side, data) {
  const cloud = store(env);
  const where = whereSpace(side.user.session_id);
  const row = { data, updated_at: Math.floor(Date.now() / 1000) };
  if (!side.hasRow) { await cloud.upsert({ session_id: side.user.session_id, ...row }); return true; }
  const at = versionOf(side.data);
  return (await cloud.patch(`${where}&data->>updatedAt=${at === null ? 'is.null' : `eq.${at}`}`, row)) > 0;
}

/** The last account combined into this one, while it can still be undone: { id, name, at, until }. */
export async function lastMerge(db, userId, now = Date.now()) {
  await ensureMergeSchema(db);
  const row = await db.prepare("SELECT id, closed_name, created_at FROM account_merges WHERE kept_id = ?1 AND status = 'done' ORDER BY created_at DESC LIMIT 1").bind(userId).first();
  return row && row.created_at + UNDO_MS > now ? { id: row.id, name: row.closed_name, at: row.created_at, until: row.created_at + UNDO_MS } : null;
}

/** Puts both accounts back as they were. What the kept one has now goes to its Backups first. */
export async function undoMerge(env, userId, id, now = Date.now()) {
  const db = env.USAGE_DB;
  const last = await lastMerge(db, userId, now);
  if (!last || last.id !== id) return { error: 'merge_gone' };
  const m = await db.prepare('SELECT * FROM account_merges WHERE id = ?1').bind(id).first();
  const copy = await db.prepare('SELECT data FROM account_merge_copies WHERE merge_id = ?1 AND user_id = ?2').bind(id, userId).first();
  const user = await getUser(db, userId);
  if (!copy || !user) return { error: 'merge_gone' };
  const { data } = await gunzipJson(new Uint8Array(copy.data));
  const row = await store(env).current(whereSpace(user.session_id));
  if (row?.data) await saveBackup(db, user.session_id, row.data, new Date(now), { moment: true });
  const before = { ...(data || {}), updatedAt: Math.max(now, (row?.data?.updatedAt || 0) + 1) };
  if (!(await replace(env, { user, hasRow: Boolean(row), data: row?.data ?? null }, before))) return { error: 'merge_changed' };
  await db.batch([
    db.prepare('UPDATE users SET pw = ?2 WHERE id = ?1').bind(m.closed_id, m.closed_pw),
    // Only if it was the closed account's: a link the kept account had stays put.
    ...(m.link_user === m.closed_id ? [db.prepare('UPDATE trailhead_links SET user_id = ?2 WHERE user_id = ?1').bind(userId, m.closed_id)] : []),
    ...(m.closed_code ? [db.prepare('INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING').bind(m.closed_id, m.closed_code, now)] : []),
    db.prepare("UPDATE account_merges SET status = 'undone' WHERE id = ?1").bind(id),
  ]);
  await db.prepare('DELETE FROM account_merge_copies WHERE merge_id = ?1').bind(id).run();
  return { ok: true, name: m.closed_name };
}

/** Deletes accounts combined into this one more than 30 days ago, as the person was told. */
export async function purgeOldMerges(env, userId, now = Date.now(), { all = false, fetchImpl = fetch } = {}) {
  const db = env.USAGE_DB;
  await ensureMergeSchema(db);
  const { results } = await db.prepare("SELECT id, closed_id FROM account_merges WHERE kept_id = ?1 AND status = 'done' AND created_at < ?2").bind(userId, all ? now + 1 : now - UNDO_MS).all();
  // Tries that never finished: only their copies go, both accounts are still in use.
  const { results: stale } = await db.prepare("SELECT id FROM account_merges WHERE kept_id = ?1 AND status != 'done' AND created_at < ?2").bind(userId, all ? now + 1 : now - UNDO_MS).all();
  for (const m of stale) {
    await db.batch([
      db.prepare('DELETE FROM account_merge_copies WHERE merge_id = ?1').bind(m.id),
      db.prepare('DELETE FROM account_merges WHERE id = ?1').bind(m.id),
    ]);
  }
  for (const m of results) {
    const u = await getUser(db, m.closed_id);
    if (u && u.pw === CLOSED) {
      await purgeOldMerges(env, u.id, now, { all: true, fetchImpl }); // accounts it had taken in itself
      await deleteAccount(env, { ...u, userId: u.id, sessionId: u.session_id }, { fetchImpl });
    }
    await db.batch([
      db.prepare('DELETE FROM account_merge_copies WHERE merge_id = ?1').bind(m.id),
      db.prepare('DELETE FROM account_merges WHERE id = ?1').bind(m.id),
    ]);
  }
}

/** When someone signs in to a closed account with its right password: the account it went into. */
export async function mergedInto(db, login, password) {
  const who = parseLogin(login);
  if (!who || typeof password !== 'string') return null;
  await ensureMergeSchema(db);
  const row = await db.prepare(`SELECT m.closed_pw, k.username, k.email FROM users u
      JOIN account_merges m ON m.closed_id = u.id AND m.status = 'done' JOIN users k ON k.id = m.kept_id
      WHERE u.${who.field === 'email' ? 'email' : 'username'} = ?1 AND u.pw = ?2 ORDER BY m.created_at DESC LIMIT 1`).bind(who.value, CLOSED).first();
  return row && await verifyPassword(password, row.closed_pw) ? nameOf(row) : null;
}

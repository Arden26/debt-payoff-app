/**
 * Who may use the features that cost the owner something (Arden, Dec 27 2026). The owner always
 * may; anyone else only once the owner switches it on for their email in Admin → People. Every
 * server route that spends checks here; hiding it in the app is only for tidiness.
 *
 *   assistant  the ✦ assistant, answered by the owner's own AI server
 *   cloud      cloud AI: the backup for every AI task, and reading photos
 *   plaid      direct bank connections through Plaid (billed per bank)
 *
 * Kept by feature and email in D1 `paid_access`, so a paid plan could later write the same rows.
 */
import { isOwner } from './auth.js';
import { plaidAllowed, plaidAllowedEmails } from './plaid.js';

export const PAID_FEATURES = ['assistant', 'cloud', 'plaid'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS paid_access (
    email TEXT NOT NULL,
    feature TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (email, feature)
  )`,
  // The older assistant-only list. Its people had the cloud too, so they keep both; the rows move
  // once, or switching someone off would bring them back.
  `CREATE TABLE IF NOT EXISTS ai_access (
    email TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  "INSERT INTO paid_access (email, feature, created_at) SELECT email, 'assistant', created_at FROM ai_access WHERE true ON CONFLICT DO NOTHING",
  "INSERT INTO paid_access (email, feature, created_at) SELECT email, 'cloud', created_at FROM ai_access WHERE true ON CONFLICT DO NOTHING",
  'DELETE FROM ai_access',
];

const ready = new WeakSet();
export async function ensureAccessSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql))); // one transaction
  ready.add(db);
}

const emailOf = (account) => String(account?.email || '').trim().toLowerCase();

/** May this account use this feature? Fails closed. */
export async function mayUse(db, env, account, feature) {
  if (!account || !PAID_FEATURES.includes(feature)) return false;
  if (isOwner(env, account)) return true;
  // The older PLAID_ALLOWED_EMAILS secret still counts.
  if (feature === 'plaid' && plaidAllowed(env, account)) return true;
  const email = emailOf(account);
  if (!email || !db) return false;
  try {
    await ensureAccessSchema(db);
    return Boolean(await db.prepare('SELECT 1 AS ok FROM paid_access WHERE email = ?1 AND feature = ?2').bind(email, feature).first());
  } catch {
    return false;
  }
}

/** { assistant, cloud, plaid } for one account. */
export async function accessOf(db, env, account) {
  const out = {};
  for (const feature of PAID_FEATURES) out[feature] = await mayUse(db, env, account, feature);
  return out;
}

/** Switches one feature on or off for an email. False for a feature that doesn't exist. */
export async function setAccess(db, email, feature, on, now = Date.now()) {
  if (!PAID_FEATURES.includes(feature)) return false;
  await ensureAccessSchema(db);
  if (on) await db.prepare('INSERT INTO paid_access (email, feature, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING').bind(email, feature, now).run();
  else await db.prepare('DELETE FROM paid_access WHERE email = ?1 AND feature = ?2').bind(email, feature).run();
  return true;
}

/** For the admin panel: [{ email, features, locked }]; `locked` come from the server's secret. */
export async function listAccess(db, env = {}) {
  await ensureAccessSchema(db);
  const { results } = await db.prepare('SELECT email, feature FROM paid_access ORDER BY created_at, email').all();
  const people = new Map();
  const at = (email) => people.get(email) ?? people.set(email, { email, features: [], locked: [] }).get(email);
  for (const r of results) at(r.email).features.push(r.feature);
  for (const email of plaidAllowedEmails(env)) {
    const p = at(email);
    if (!p.features.includes('plaid')) p.features.push('plaid');
    p.locked.push('plaid');
  }
  return [...people.values()];
}

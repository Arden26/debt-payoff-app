/** D1: connected mailboxes and the alerts found in them that the app hasn't added yet. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS mail_links (
    user_id TEXT NOT NULL,
    address TEXT NOT NULL,
    kind TEXT NOT NULL,
    secret TEXT NOT NULL,
    cursor TEXT,
    error TEXT,
    last_sync INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, address)
  )`,
  `CREATE TABLE IF NOT EXISTS mail_items (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    item TEXT NOT NULL,
    at INTEGER NOT NULL,
    claimed_at INTEGER,
    PRIMARY KEY (user_id, id)
  )`,
  'CREATE TABLE IF NOT EXISTS mail_states (state TEXT PRIMARY KEY, user_id TEXT NOT NULL, at INTEGER NOT NULL)',
];
export const MAX_MAILBOXES = 3;
const KEEP_MS = 30 * 86400000;

const ready = new WeakSet();
export async function ensureMailSchema(db) {
  if (ready.has(db)) return;
  for (const sql of SCHEMA) await db.prepare(sql).run();
  // What has been seen so far (counts and the last alert's time), added after the first release.
  try { await db.prepare('ALTER TABLE mail_links ADD COLUMN stats TEXT').run(); } catch { /* already there */ }
  ready.add(db);
}

export async function listLinks(db, userId) {
  const { results } = await db.prepare('SELECT * FROM mail_links WHERE user_id = ? ORDER BY created_at').bind(userId).all();
  return results || [];
}

export async function saveLink(db, userId, { address, kind, secret, cursor = null }, now = Date.now()) {
  await db.prepare(
    `INSERT INTO mail_links (user_id, address, kind, secret, cursor, error, last_sync, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(user_id, address) DO UPDATE SET kind = excluded.kind, secret = excluded.secret, cursor = excluded.cursor, error = NULL, last_sync = excluded.last_sync`,
  ).bind(userId, address, kind, secret, cursor && JSON.stringify(cursor), now, now).run();
}

export async function markSync(db, userId, address, { cursor, stats = null, error = null }, now = Date.now()) {
  await db.prepare('UPDATE mail_links SET cursor = COALESCE(?, cursor), stats = COALESCE(?, stats), error = ?, last_sync = ? WHERE user_id = ? AND address = ?')
    .bind(cursor ? JSON.stringify(cursor) : null, stats ? JSON.stringify(stats) : null, error, now, userId, address).run();
}

export const linkStats = (link) => { try { return JSON.parse(link.stats) || null; } catch { return null; } };

/** Add one read's counts to what was already counted. */
export function addStats(old, fresh, items, now) {
  const sum = (a = {}, b = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k) => [k, (a[k] || 0) + (b[k] || 0)]));
  return {
    bank: (old?.bank || 0) + fresh.bank,
    read: (old?.read || 0) + fresh.read,
    skipped: sum(old?.skipped, fresh.skipped),
    from: sum(old?.from, fresh.from),
    lately: fresh.lately || old?.lately || {},
    lastAlert: items.length ? Math.max(...items.map((i) => i.at)) : old?.lastAlert || null,
  };
}

export async function removeLink(db, userId, address) {
  await db.prepare('DELETE FROM mail_links WHERE user_id = ? AND address = ?').bind(userId, address).run();
}

/** Keeps the new ones and returns them (the same mail in two inboxes counts once). */
export async function addItems(db, userId, items, now = Date.now()) {
  if (!items.length) return [];
  const fresh = [];
  for (const i of items) {
    if (!await db.prepare('SELECT 1 AS n FROM mail_items WHERE user_id = ? AND id = ?').bind(userId, i.id).first()) fresh.push(i);
  }
  await db.batch([
    ...items.map((i) => db.prepare('INSERT OR IGNORE INTO mail_items (user_id, id, item, at, claimed_at) VALUES (?, ?, ?, ?, NULL)')
      .bind(userId, i.id, JSON.stringify(i), now)),
    db.prepare('DELETE FROM mail_items WHERE user_id = ? AND claimed_at IS NOT NULL AND claimed_at < ?').bind(userId, now - KEEP_MS),
  ]);
  return fresh;
}

export async function unclaimedItems(db, userId) {
  const { results } = await db.prepare('SELECT item FROM mail_items WHERE user_id = ? AND claimed_at IS NULL ORDER BY at LIMIT 100').bind(userId).all();
  return (results || []).map((r) => JSON.parse(r.item));
}

export async function claimItems(db, userId, ids, now = Date.now()) {
  const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && /^em_[0-9a-f]{20}$/.test(id)).slice(0, 100);
  if (!clean.length) return 0;
  await db.batch(clean.map((id) => db.prepare('UPDATE mail_items SET claimed_at = ? WHERE user_id = ? AND id = ? AND claimed_at IS NULL').bind(now, userId, id)));
  return clean.length;
}

export async function deleteMailData(db, userId) {
  await ensureMailSchema(db);
  for (const table of ['mail_links', 'mail_items', 'mail_states']) await db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId).run();
}

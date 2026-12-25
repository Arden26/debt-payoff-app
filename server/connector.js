/**
 * Agent apps (Claude, Muse…) connected to an account, shared by the app (functions/api/agents.js)
 * and the connector Worker (workers/mcp). Three small D1 tables, tokens kept only as SHA-256:
 *
 * - agent_links: the one-tap sign-in. The signed-in app makes a `ticket` (10 minutes, works once).
 *   Its link opens the Worker's /start, which swaps it for a `browser` token (15 minutes, a cookie
 *   there), so the Allow page knows who you are and doesn't ask for a password again.
 * - agent_apps: one row per connected app, so Settings can list and disconnect it. A connection
 *   whose row is gone stops working on its next request.
 * - agent_data_tokens: lets the Worker load and save one account's data through the app's own
 *   /api/load and /api/save for a minute, so it needs no database keys of its own.
 */
import { hashToken, randomToken } from './auth.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS agent_links (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS agent_apps (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    connected_at INTEGER NOT NULL,
    last_used INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS agent_apps_user ON agent_apps (user_id)',
  `CREATE TABLE IF NOT EXISTS agent_data_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];

const ready = new WeakSet();
export async function ensureConnectorSchema(db) {
  if (ready.has(db)) return;
  for (const sql of SCHEMA) await db.prepare(sql).run();
  ready.add(db);
}

export const TICKET_MS = 10 * 60000;
export const BROWSER_MS = 15 * 60000;
const DATA_TOKEN_MS = 60000;
/** A connection can't outlive its refresh token (workers/mcp/src/index.js). */
export const CONNECTION_MS = 90 * 86400000;
const TOUCH_MS = 3600000;

const isToken = (t) => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t);

export const CONNECTOR_URL = 'https://financeos-mcp.spotterlink.app';

/** A one-tap sign-in token of `kind` ('ticket' or 'browser') for the account. */
export async function createLink(db, userId, kind, now = Date.now()) {
  await ensureConnectorSchema(db);
  const token = randomToken();
  await db.prepare('DELETE FROM agent_links WHERE expires_at < ?1').bind(now).run();
  await db.prepare('INSERT INTO agent_links (token_hash, kind, user_id, expires_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(await hashToken(token), kind, userId, now + (kind === 'ticket' ? TICKET_MS : BROWSER_MS)).run();
  return token;
}

/** The user id a sign-in token is for, or null. Doesn't use it up. */
export async function peekLink(db, token, kind, now = Date.now()) {
  if (!isToken(token)) return null;
  await ensureConnectorSchema(db);
  const row = await db.prepare('SELECT user_id FROM agent_links WHERE token_hash = ?1 AND kind = ?2 AND expires_at > ?3')
    .bind(await hashToken(token), kind, now).first();
  return row?.user_id ?? null;
}

/** Like peekLink, but the token works only this once (one DELETE, so two tries can't both win). */
export async function spendLink(db, token, kind, now = Date.now()) {
  if (!isToken(token)) return null;
  await ensureConnectorSchema(db);
  const row = await db.prepare('DELETE FROM agent_links WHERE token_hash = ?1 AND kind = ?2 AND expires_at > ?3 RETURNING user_id')
    .bind(await hashToken(token), kind, now).first();
  return row?.user_id ?? null;
}

// ── Connected apps ────────────────────────────────────────────────────────────

export async function addApp(db, userId, name, now = Date.now()) {
  await ensureConnectorSchema(db);
  const id = randomToken().slice(0, 24);
  await db.prepare('INSERT INTO agent_apps (id, user_id, name, connected_at, last_used) VALUES (?1, ?2, ?3, ?4, NULL)')
    .bind(id, userId, String(name || 'Agent app').slice(0, 60), now).run();
  return id;
}

/** Is this connection still on? Also notes when it was last used (at most once an hour). */
export async function checkApp(db, userId, id, now = Date.now()) {
  if (typeof id !== 'string' || !id) return false;
  await ensureConnectorSchema(db);
  const row = await db.prepare('SELECT last_used FROM agent_apps WHERE id = ?1 AND user_id = ?2').bind(id, userId).first();
  if (!row) return false;
  if (!(row.last_used > now - TOUCH_MS)) {
    await db.prepare('UPDATE agent_apps SET last_used = ?3 WHERE id = ?1 AND user_id = ?2').bind(id, userId, now).run();
  }
  return true;
}

/** Apps that finished connecting: one that never came back after Allow isn't connected. */
export async function listApps(db, userId, now = Date.now()) {
  await ensureConnectorSchema(db);
  const { results } = await db.prepare(
    'SELECT id, name, connected_at, last_used FROM agent_apps WHERE user_id = ?1 AND connected_at > ?2 AND last_used IS NOT NULL ORDER BY connected_at DESC LIMIT 20',
  ).bind(userId, now - CONNECTION_MS).all();
  return (results || []).map((r) => ({ id: r.id, name: r.name, connectedAt: r.connected_at, lastUsed: r.last_used ?? null }));
}

export async function removeApp(db, userId, id) {
  await ensureConnectorSchema(db);
  await db.prepare('DELETE FROM agent_apps WHERE id = ?1 AND user_id = ?2').bind(String(id), userId).run();
}

/** Everything here that belongs to an account: every connection stops working. */
export async function removeAllApps(db, userId) {
  await ensureConnectorSchema(db);
  for (const table of ['agent_apps', 'agent_links', 'agent_data_tokens']) {
    await db.prepare(`DELETE FROM ${table} WHERE user_id = ?1`).bind(userId).run();
  }
}

// ── The Worker's way to the data ──────────────────────────────────────────────

export const DATA_PATHS = ['/api/load', '/api/save'];
const SCHEME = 'Connector ';

export async function createDataToken(db, userId, now = Date.now()) {
  await ensureConnectorSchema(db);
  const token = randomToken();
  await db.prepare('DELETE FROM agent_data_tokens WHERE expires_at < ?1').bind(now).run();
  await db.prepare('INSERT INTO agent_data_tokens (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)')
    .bind(await hashToken(token), userId, now + DATA_TOKEN_MS).run();
  return SCHEME + token;
}

/** The account a Worker request is for (same shape as accountFromRequest), or null. */
export async function accountFromConnector(db, request, now = Date.now()) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith(SCHEME) ? header.slice(SCHEME.length) : '';
  if (!isToken(token) || !DATA_PATHS.includes(new URL(request.url).pathname)) return null;
  await ensureConnectorSchema(db);
  const row = await db.prepare(`SELECT u.id, u.email, u.username, u.role, u.session_id
    FROM agent_data_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?1 AND t.expires_at > ?2`)
    .bind(await hashToken(token), now).first();
  return row ? { userId: row.id, email: row.email, username: row.username, role: row.role, sessionId: row.session_id } : null;
}

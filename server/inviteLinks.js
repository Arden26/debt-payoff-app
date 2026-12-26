/**
 * One-time invite links: the owner makes one in the admin panel and sends it to someone, who can
 * then create an account with any email.
 *
 * - The link (/#invite=<token>) carries a random token; D1 keeps only its SHA-256, so the
 *   database never holds a usable link. It can't be shown again: make a new one instead.
 * - Opening the link only checks it. It's used up when an account is created, and the row is
 *   deleted first, so two sign-ups at the same moment can't both get in.
 * - Unused links expire after 7 days, and the owner can cancel one sooner.
 */
import { randomToken, hashToken } from './auth.js';

export const INVITE_LINK_DAYS = 7;

const SCHEMA = `CREATE TABLE IF NOT EXISTS invite_links (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
)`;

const ready = new WeakSet();
export async function ensureInviteLinkSchema(db) {
  if (ready.has(db)) return;
  await db.prepare(SCHEMA).run();
  ready.add(db);
}

const validToken = (token) => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);

/** A new link. Returns the token itself (only chance to see it) and when it stops working. */
export async function createInviteLink(db, now = Date.now()) {
  await ensureInviteLinkSchema(db);
  const token = randomToken();
  const expiresAt = now + INVITE_LINK_DAYS * 86400000;
  await db.prepare('DELETE FROM invite_links WHERE expires_at < ?1').bind(now).run();
  await db.prepare('INSERT INTO invite_links (token_hash, expires_at, created_at) VALUES (?1, ?2, ?3)')
    .bind(await hashToken(token), expiresAt, now).run();
  return { token, expiresAt };
}

/** True while the link can still be used. Changes nothing. */
export async function checkInviteLink(db, token, now = Date.now()) {
  if (!validToken(token)) return false;
  await ensureInviteLinkSchema(db);
  const row = await db.prepare('SELECT expires_at FROM invite_links WHERE token_hash = ?1').bind(await hashToken(token)).first();
  return Boolean(row) && row.expires_at >= now;
}

/** Uses the link up. Returns what `restoreInviteLink` needs, or null if it's gone or expired. */
export async function redeemInviteLink(db, token, now = Date.now()) {
  if (!validToken(token)) return null;
  await ensureInviteLinkSchema(db);
  const row = await db.prepare('DELETE FROM invite_links WHERE token_hash = ?1 RETURNING token_hash, expires_at, created_at')
    .bind(await hashToken(token)).first();
  return row && row.expires_at >= now ? row : null;
}

/** Puts a redeemed link back when the account couldn't be created after all. */
export async function restoreInviteLink(db, row) {
  await db.prepare('INSERT INTO invite_links (token_hash, expires_at, created_at) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING')
    .bind(row.token_hash, row.expires_at, row.created_at).run();
}

/** Unused links, newest first. `id` is the stored hash: enough to cancel one, not to use it. */
export async function listInviteLinks(db, now = Date.now()) {
  await ensureInviteLinkSchema(db);
  const { results } = await db.prepare('SELECT token_hash AS id, created_at, expires_at FROM invite_links WHERE expires_at >= ?1 ORDER BY created_at DESC')
    .bind(now).all();
  return results;
}

export async function revokeInviteLink(db, id) {
  await ensureInviteLinkSchema(db);
  await db.prepare('DELETE FROM invite_links WHERE token_hash = ?1').bind(String(id || '')).run();
}

export const inviteUrl = (origin, token) => `${origin}/#invite=${token}`;

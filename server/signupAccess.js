/**
 * Who can join, chosen by the owner in the admin panel:
 * - 'invite' (the default): invited emails and one-time invite links only.
 * - 'approval': anyone can ask. A request is NOT an account: it can't sign in or reach any part of
 *   the app. Approving it creates the account with the password the person chose.
 * - 'open': anyone can create an account.
 *
 * Invited emails and invite links work in every mode. Emails that have been given something extra
 * (AI assistant, Plaid) are never free for a stranger to claim, since sign-up doesn't prove who
 * owns an email.
 */
import { isAdminEmail, newSpaceId, verifyPassword, parseLogin } from './auth.js';
import { plaidAllowed } from './plaid.js';
import { aiAllowed } from './usage.js';

export const SIGNUP_MODES = ['invite', 'approval', 'open'];
export const MAX_PENDING = 50;
export const REQUESTS_PER_IP = 3; // per 15 minutes
export const REQUEST_DAYS = 30;
export const OPEN_SIGNUPS_PER_DAY = 20;
const DAY = 86400000;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS join_requests (
    email TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    pw TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
];

const ready = new WeakSet();
export async function ensureSignupSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** The owner's choice. Anything unreadable or unknown means invite only. */
export async function getSignupMode(db) {
  try {
    await ensureSignupSchema(db);
    const row = await db.prepare("SELECT value FROM app_settings WHERE key = 'signup_mode'").first();
    return SIGNUP_MODES.includes(row?.value) ? row.value : 'invite';
  } catch {
    return 'invite';
  }
}

export async function setSignupMode(db, mode) {
  if (!SIGNUP_MODES.includes(mode)) return false;
  await ensureSignupSchema(db);
  await db.prepare("INSERT INTO app_settings (key, value) VALUES ('signup_mode', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1")
    .bind(mode).run();
  return true;
}

/**
 * What stands in the password column for someone who joined with Trailhead and has no password
 * here: it also carries who they are there, so a request approved later still opens for them.
 * No password can match it (server/auth.js only accepts pbkdf2 ones).
 */
const TRAILHEAD_PW = 'trailhead$';
export const trailheadPw = (sub) => `${TRAILHEAD_PW}${sub}`;
const trailheadSub = (pw) => (String(pw).startsWith(TRAILHEAD_PW) ? pw.slice(TRAILHEAD_PW.length) : null);

/** False for an account that has only ever signed in with Trailhead. */
export async function hasPassword(db, userId) {
  const row = await db.prepare('SELECT pw FROM users WHERE id = ?1').bind(userId).first();
  return String(row?.pw).startsWith('pbkdf2$');
}

/** True when this Trailhead person's request to join is still waiting. */
export async function isRequested(db, sub) {
  await ensureSignupSchema(db);
  return Boolean(await db.prepare('SELECT 1 AS x FROM join_requests WHERE pw = ?1').bind(trailheadPw(sub)).first());
}

/** True when this email unlocks something, so only an invite may register it. */
export async function reservedEmail(db, env, email) {
  return plaidAllowed(env, { email }) || await aiAllowed(db, env, { email });
}

/**
 * Creates the account (the admin's takes over their existing data; others start fresh).
 * Returns the user row, or null when the email or username was taken meanwhile.
 */
export async function createAccount(db, env, { email, username, pw }, now = Date.now()) {
  const sub = trailheadSub(pw);
  const admin = isAdminEmail(env, email);
  const user = {
    id: crypto.randomUUID(),
    email,
    username,
    role: admin ? 'admin' : 'user',
    session_id: admin && env.ADMIN_SYNC_CODE ? String(env.ADMIN_SYNC_CODE).trim().toLowerCase() : newSpaceId(),
  };
  try {
    await db.prepare('INSERT INTO users (id, email, username, pw, role, session_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(user.id, email, username, pw, user.role, user.session_id, now).run();
  } catch {
    return null;
  }
  await ensureSignupSchema(db);
  if (sub) {
    await db.prepare('INSERT INTO trailhead_links (sub, user_id, email, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING')
      .bind(sub, user.id, email, now).run();
  }
  await db.batch([
    db.prepare('DELETE FROM invites WHERE email = ?1').bind(email),
    db.prepare('DELETE FROM join_requests WHERE email = ?1').bind(email),
  ]);
  return user;
}

const clearOld = (db, now) => db.prepare('DELETE FROM join_requests WHERE created_at < ?1').bind(now - REQUEST_DAYS * DAY).run();

/** Waiting requests, newest first. Never the password hash. */
export async function listRequests(db, now = Date.now()) {
  await ensureSignupSchema(db);
  await clearOld(db, now);
  const { results } = await db.prepare('SELECT email, username, created_at FROM join_requests ORDER BY created_at DESC').all();
  return results;
}

/**
 * Stores a request. A second one for the same email changes nothing (so nobody can swap the
 * password on someone else's). Returns { error } or { added, quiet }; `quiet` is true when another
 * arrived in the last 10 minutes, so the owner isn't pinged again.
 */
export async function addRequest(db, { email, username, pw }, now = Date.now()) {
  await ensureSignupSchema(db);
  await clearOld(db, now);
  if (await db.prepare('SELECT 1 AS x FROM join_requests WHERE email = ?1').bind(email).first()) return { added: false };
  if (await db.prepare('SELECT 1 AS x FROM join_requests WHERE username = ?1').bind(username).first()) return { error: 'username_taken' };
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM join_requests').first();
  if (n >= MAX_PENDING) return { error: 'requests_full' };
  const recent = await db.prepare('SELECT 1 AS x FROM join_requests WHERE created_at > ?1').bind(now - 10 * 60000).first();
  await db.prepare('INSERT INTO join_requests (email, username, pw, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING')
    .bind(email, username, pw, now).run();
  return { added: true, quiet: Boolean(recent) };
}

/** True when this sign-in matches a request that's still waiting. */
export async function isWaiting(db, identifier, password) {
  const who = parseLogin(identifier);
  if (!who) return false;
  await ensureSignupSchema(db);
  const row = await db.prepare(`SELECT pw FROM join_requests WHERE ${who.field === 'email' ? 'email' : 'username'} = ?1`)
    .bind(who.value).first();
  return Boolean(row) && verifyPassword(password, row.pw);
}

/** Turns a request into an account. Returns the user, or null when the request is gone. */
export async function approveRequest(db, env, email, now = Date.now()) {
  await ensureSignupSchema(db);
  const row = await db.prepare('DELETE FROM join_requests WHERE email = ?1 RETURNING email, username, pw').bind(email).first();
  if (!row) return null;
  if (await db.prepare('SELECT 1 AS x FROM users WHERE email = ?1').bind(email).first()) return null;
  // If the username went to someone else meanwhile, they can pick one in Settings.
  const taken = await db.prepare('SELECT 1 AS x FROM users WHERE username = ?1').bind(row.username).first();
  return createAccount(db, env, { ...row, username: taken ? null : row.username }, now);
}

export async function declineRequest(db, email) {
  await ensureSignupSchema(db);
  await db.prepare('DELETE FROM join_requests WHERE email = ?1').bind(email).run();
}

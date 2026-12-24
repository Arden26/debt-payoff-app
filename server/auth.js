/**
 * Accounts and sign-in for FinanceOS, stored in D1.
 *
 * - Passwords: PBKDF2-SHA256, 100,000 iterations (the Workers maximum), 16-byte random salt.
 * - Sessions: a random 32-byte token in an HttpOnly, Secure, SameSite=Lax cookie. Only its
 *   SHA-256 hash is stored, so a database leak doesn't hand out logins.
 * - Sign-up is invite-only: the ADMIN_EMAIL secret, or an email the admin has invited.
 * - Failed sign-ins are limited per account from one address and per address (10 per 15 minutes).
 *   A much higher limit counts every address together (50), and a browser that has signed in to
 *   the account before is exempt from it, so a stranger's wrong guesses can't lock the owner out.
 * - Each account owns one data space (the old "sync code"), resolved on the server for every
 *   request, so a code typed into the browser no longer grants access to anything.
 */

import { plaidAllowed } from './plaid.js';
import { tellerConfigured } from './teller.js';

export const COOKIE = 'fos_session';
/** Marks a browser that has signed in here before. It grants nothing on its own. */
export const DEVICE_COOKIE = 'fos_device';
const DEVICE_DAYS = 365;
const MAX_DEVICES = 20;
export const SESSION_DAYS = 60;
const PBKDF2_ITERATIONS = 100000;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
export const MAX_FAILED_ATTEMPTS = 10;
export const MAX_FAILED_ALL_ADDRESSES = 50;

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (str) => Uint8Array.from(str.match(/../g) || [], (h) => parseInt(h, 16));

export const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
export const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
export const validPassword = (pw) => typeof pw === 'string' && pw.length >= 10 && pw.length <= 200;

/** Usernames: 3–20 characters, letters, numbers, dots and underscores; stored lowercase. */
export const normalizeUsername = (name) => String(name || '').trim().replace(/^@/, '').toLowerCase();
export const validUsername = (name) => /^[a-z0-9](?:[a-z0-9._]{1,18})[a-z0-9]$/.test(name) && !/[._]{2}/.test(name);

/** "Email or username" on the sign-in form: anything with an @ is an email. */
export function parseLogin(identifier) {
  const raw = String(identifier || '').trim();
  if (raw.includes('@') && !raw.startsWith('@')) {
    const email = normalizeEmail(raw);
    return validEmail(email) ? { field: 'email', value: email } : null;
  }
  const username = normalizeUsername(raw);
  return validUsername(username) ? { field: 'username', value: username } : null;
}

// ── Passwords ─────────────────────────────────────────────────────────────────

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${hex(salt)}$${hex(hash)}`;
}

/** Constant-time comparison of the derived key. */
export async function verifyPassword(password, stored) {
  const [scheme, iter, saltHex, hashHex] = String(stored || '').split('$');
  if (scheme !== 'pbkdf2' || !saltHex || !hashHex) return false;
  const actual = new Uint8Array(await pbkdf2(password, unhex(saltHex), Number(iter)));
  const expected = unhex(hashHex);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

// A real-looking hash to verify against when the email doesn't exist, so response time
// doesn't reveal which emails have accounts.
const DUMMY_HASH = 'pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';
export const burnTime = (password) => verifyPassword(password, DUMMY_HASH);

// ── Tokens and ids ────────────────────────────────────────────────────────────

export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const hashToken = async (token) => hex(await crypto.subtle.digest('SHA-256', enc.encode(token)));

/** Data-space id for a new account, same shape as the old sync codes (e.g. "pqr-048271-…"). */
export function newSpaceId() {
  const chars = 'abcdefghjkmnpqrstuvwxyz';
  const r = crypto.getRandomValues(new Uint32Array(5));
  const letters = Array.from({ length: 3 }, (_, i) => chars[r[i] % chars.length]).join('');
  // Longer than a typeable sync code: nobody needs to type it any more.
  return `${letters}-${(r[3] % 1e6).toString().padStart(6, '0')}-${r[4].toString(36)}`;
}

// ── Cookies ───────────────────────────────────────────────────────────────────

export function readCookie(request, name = COOKIE) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export function sessionCookie(token, maxAgeSeconds = SESSION_DAYS * 86400) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
export const deviceCookie = (token) => `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DEVICE_DAYS * 86400}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

// ── Storage ───────────────────────────────────────────────────────────────────

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    pw TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    session_id TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions (user_id)',
  `CREATE TABLE IF NOT EXISTS invites (
    email TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_attempts (
    key TEXT NOT NULL,
    win INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key, win)
  )`,
  `CREATE TABLE IF NOT EXISTS known_devices (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS known_devices_user ON known_devices (user_id)',
];

const schemaReady = new WeakSet(); // per database binding
export async function ensureAuthSchema(db) {
  if (schemaReady.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  // Usernames were added after the first accounts table; add the column if it's missing.
  const cols = await db.prepare('PRAGMA table_info(users)').all();
  if (!cols.results.some((c) => c.name === 'username')) {
    await db.prepare('ALTER TABLE users ADD COLUMN username TEXT').run();
  }
  await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users (username)').run();
  schemaReady.add(db);
}

const windowOf = (now) => Math.floor(now / ATTEMPT_WINDOW_MS);

/** True if any of the keys (email, IP) already used up its failed attempts in this window. */
export async function isLockedOut(db, keys, now = Date.now(), max = MAX_FAILED_ATTEMPTS) {
  const win = windowOf(now);
  for (const key of keys) {
    const row = await db.prepare('SELECT count FROM auth_attempts WHERE key = ?1 AND win = ?2').bind(key, win).first();
    if ((row?.count ?? 0) >= max) return true;
  }
  return false;
}

export async function recordFailure(db, keys, now = Date.now()) {
  const win = windowOf(now);
  await db.batch(keys.map((key) => db
    .prepare('INSERT INTO auth_attempts (key, win, count) VALUES (?1, ?2, 1) ON CONFLICT (key, win) DO UPDATE SET count = count + 1')
    .bind(key, win)));
  if (Math.random() < 0.05) await db.prepare('DELETE FROM auth_attempts WHERE win < ?1').bind(win - 1).run();
}

/** True when this browser's device token belongs to the account. */
export async function isKnownDevice(db, userId, token) {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return false;
  const row = await db.prepare('SELECT 1 AS ok FROM known_devices WHERE token_hash = ?1 AND user_id = ?2')
    .bind(await hashToken(token), userId).first();
  return Boolean(row);
}

/** Remembers this browser for the account. Returns the token for its cookie (kept if already known). */
export async function rememberDevice(db, userId, current, now = Date.now()) {
  if (await isKnownDevice(db, userId, current)) return current;
  const token = randomToken();
  await db.batch([
    db.prepare('INSERT INTO known_devices (token_hash, user_id, created_at) VALUES (?1, ?2, ?3)')
      .bind(await hashToken(token), userId, now),
    db.prepare(`DELETE FROM known_devices WHERE user_id = ?1 AND token_hash NOT IN
                (SELECT token_hash FROM known_devices WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)`)
      .bind(userId, MAX_DEVICES),
  ]);
  return token;
}

/**
 * The counters for guessing at one account from one address. `keys` are all counted on a failure;
 * `near` (this address) locks everyone on it, `wide` (all addresses) only unknown browsers.
 */
export function guessKeys(account, ip) {
  const near = [`${account}|${ip}`, `ip:${ip}`];
  const wide = `all:${account}`;
  return { near, wide, keys: [...near, wide] };
}

/**
 * Checks an email-or-username and password, with the lockout above. `device` is the browser's
 * device cookie, if it sent one.
 * Returns { user } (id, email, username, role, session_id) or { error: 'wrong' | 'locked' }.
 * Used by the app's sign-in and by the Claude connector's sign-in page (workers/mcp).
 */
export async function checkLogin(db, identifier, password, ip = 'local', device = null) {
  const who = parseLogin(identifier);
  if (!who || typeof password !== 'string' || password.length > 200) return { error: 'wrong' };
  const { near, wide, keys } = guessKeys(`${who.field}:${who.value}`, ip);
  if (await isLockedOut(db, near)) return { error: 'locked' };
  const user = await db
    .prepare(`SELECT id, pw, email, username, role, session_id FROM users WHERE ${who.field === 'email' ? 'email' : 'username'} = ?1`)
    .bind(who.value)
    .first();
  if (await isLockedOut(db, [wide], Date.now(), MAX_FAILED_ALL_ADDRESSES)
    && !(user && await isKnownDevice(db, user.id, device))) return { error: 'locked' };
  const ok = user ? await verifyPassword(password, user.pw) : (await burnTime(password), false);
  if (!ok) {
    await recordFailure(db, keys);
    return { error: 'wrong' };
  }
  const { pw, ...rest } = user; // eslint-disable-line no-unused-vars
  return { user: rest };
}

export async function createSession(db, userId, now = Date.now()) {
  const token = randomToken();
  await db
    .prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(await hashToken(token), userId, now + SESSION_DAYS * 86400000, now)
    .run();
  return token;
}

/** The signed-in account for this request, or null. Extends sessions that are past halfway. */
export async function accountFromRequest(db, request, now = Date.now()) {
  const token = readCookie(request);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await hashToken(token);
  const row = await db
    .prepare(`SELECT s.expires_at, u.id, u.email, u.username, u.role, u.session_id
              FROM auth_sessions s JOIN users u ON u.id = s.user_id
              WHERE s.token_hash = ?1`)
    .bind(tokenHash)
    .first();
  if (!row) return null;
  if (row.expires_at < now) {
    await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?1').bind(tokenHash).run();
    return null;
  }
  if (row.expires_at - now < (SESSION_DAYS / 2) * 86400000) {
    await db.prepare('UPDATE auth_sessions SET expires_at = ?2 WHERE token_hash = ?1')
      .bind(tokenHash, now + SESSION_DAYS * 86400000).run();
  }
  return { userId: row.id, email: row.email, username: row.username, role: row.role, sessionId: row.session_id };
}

export async function endSession(db, request) {
  const token = readCookie(request);
  if (token) await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?1').bind(await hashToken(token)).run();
}

export const isAdminEmail = (env, email) => Boolean(env.ADMIN_EMAIL) && normalizeEmail(env.ADMIN_EMAIL) === email;

/** The app owner: the admin role, or the account whose email is ADMIN_EMAIL. Sees the admin panel. */
export const isOwner = (env, account) => Boolean(account) && (account.role === 'admin' || isAdminEmail(env, account.email));

export async function canSignUp(db, env, email) {
  if (isAdminEmail(env, email)) return true;
  const row = await db.prepare('SELECT 1 AS ok FROM invites WHERE email = ?1').bind(email).first();
  return Boolean(row);
}

/**
 * What the browser learns about the signed-in account. `plaid`: may connect banks directly.
 * `admin`: sees the admin panel (the server checks again on every admin request).
 */
export const publicAccount = (a, env = {}) => ({
  email: a.email,
  username: a.username ?? null,
  role: a.role,
  sessionId: a.sessionId,
  plaid: plaidAllowed(env, a),
  teller: tellerConfigured(env),
  admin: isOwner(env, a),
});

// ── Password change, sign out elsewhere ───────────────────────────────────────

/** Ends every session of this account except the one making the request. Returns how many ended. */
export async function endOtherSessions(db, request, userId) {
  const token = readCookie(request);
  const keep = token ? await hashToken(token) : '';
  const res = await db.prepare('DELETE FROM auth_sessions WHERE user_id = ?1 AND token_hash != ?2').bind(userId, keep).run();
  return res?.meta?.changes ?? 0;
}

/**
 * Checks the account's current password, with the same lockout as sign-in (10 wrong in 15
 * minutes), so a stolen session can't be used to change the password or delete the account.
 * Returns null when it's right, else an error code.
 */
export async function checkCurrentPassword(db, userId, password, ip = 'local') {
  if (typeof password !== 'string' || !password || password.length > 200) return 'wrong_password';
  const keys = [`user:${userId}`, `ip:${ip}`];
  if (await isLockedOut(db, keys)) return 'locked';
  const row = await db.prepare('SELECT pw FROM users WHERE id = ?1').bind(userId).first();
  if (!row || !(await verifyPassword(password, row.pw))) {
    await recordFailure(db, keys);
    return 'wrong_password';
  }
  return null;
}

export async function setPassword(db, userId, password) {
  await db.prepare('UPDATE users SET pw = ?2 WHERE id = ?1').bind(userId, await hashPassword(password)).run();
}

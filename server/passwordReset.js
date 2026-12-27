/**
 * Forgot password.
 *
 * - A reset link carries a random one-time token; D1 keeps only its SHA-256 (`password_resets`),
 *   like sign-in sessions. A link from email works for 1 hour, one the owner makes in the admin
 *   panel for 24 hours. Using a link, or asking for a new one, ends the account's older links.
 * - Setting the new password signs the account out everywhere and signs this device in.
 * - "Send me a link" never says whether an email has an account; it's limited to 3 a quarter
 *   hour per email or username and 10 per IP, so nobody can flood someone's inbox.
 * - Email goes out through Cloudflare Email Service (REST) when EMAIL_API_TOKEN, EMAIL_FROM and
 *   CF_ACCOUNT_ID are set. Without them the owner makes links in the admin panel instead.
 */
import {
  randomToken, hashPassword, hashToken, setPassword, parseLogin, isLockedOut, recordFailure,
} from './auth.js';

export const EMAIL_LINK_MINUTES = 60;
export const OWNER_LINK_HOURS = 24;
export const FORGOT_PER_ACCOUNT = 3;
export const FORGOT_PER_IP = 10;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets (user_id)',
];

const ready = new WeakSet();
export async function ensureResetSchema(db) {
  if (ready.has(db)) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** A new link token for this account (older ones stop working). Returns the token itself. */
export async function createResetToken(db, userId, ttlMs, now = Date.now()) {
  await ensureResetSchema(db);
  const token = randomToken();
  await db.batch([
    db.prepare('DELETE FROM password_resets WHERE user_id = ?1 OR expires_at < ?2').bind(userId, now),
    db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)')
      .bind(await hashToken(token), userId, now + ttlMs, now),
  ]);
  return token;
}

export const validResetToken = (token) => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);

/**
 * Uses a link: sets the new password, ends every session and every other link of the account.
 * Returns the user row (id, email, username, role, session_id) or null when the link is unknown,
 * used or expired. The token row is deleted first, so a link can't be used twice even by two
 * requests at once.
 */
export async function redeemResetToken(db, token, password, now = Date.now()) {
  if (!validResetToken(token)) return null;
  await ensureResetSchema(db);
  const tokenHash = await hashToken(token);
  const row = await db.prepare('DELETE FROM password_resets WHERE token_hash = ?1 RETURNING user_id, expires_at')
    .bind(tokenHash).first();
  if (!row || row.expires_at < now) return null;
  const user = await db.prepare('SELECT id, email, username, role, session_id FROM users WHERE id = ?1').bind(row.user_id).first();
  if (!user) return null;
  await setPassword(db, user.id, password);
  await db.batch([
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?1').bind(user.id),
    db.prepare('DELETE FROM password_resets WHERE user_id = ?1').bind(user.id),
  ]);
  return user;
}

/** Sets a new password and ends every session, remembered device and reset link, all at once. */
export async function resetAccount(db, userId, password) {
  await ensureResetSchema(db);
  const pw = await hashPassword(password);
  await db.batch([
    db.prepare('UPDATE users SET pw = ?2 WHERE id = ?1').bind(userId, pw),
    ...['auth_sessions', 'known_devices', 'password_resets'].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?1`).bind(userId)),
  ]);
}

/** The account for an email or username, or null. */
export async function findAccount(db, identifier) {
  const who = parseLogin(identifier);
  if (!who) return null;
  return db.prepare(`SELECT id, email FROM users WHERE ${who.field === 'email' ? 'email' : 'username'} = ?1`)
    .bind(who.value).first();
}

/** True when this request may ask for another link (and counts it). */
export async function allowForgot(db, identifier, ip, now = Date.now()) {
  const who = parseLogin(identifier);
  const accountKey = `forgot:${who ? `${who.field}:${who.value}` : 'none'}`;
  const ipKey = `forgotip:${ip}`;
  if (await isLockedOut(db, [accountKey], now, FORGOT_PER_ACCOUNT)) return false;
  if (await isLockedOut(db, [ipKey], now, FORGOT_PER_IP)) return false;
  await recordFailure(db, [accountKey, ipKey], now);
  return true;
}

export const resetUrl = (origin, token) => `${origin}/#reset=${token}`;

// ── Email ─────────────────────────────────────────────────────────────────────

export const emailConfigured = (env) => Boolean(env.EMAIL_API_TOKEN && env.EMAIL_FROM && env.CF_ACCOUNT_ID);

/** Sends one email through Cloudflare Email Service. Resolves true when it was accepted. */
export async function sendEmail(env, { to, subject, text, html }, fetchImpl = fetch) {
  if (!emailConfigured(env)) return false;
  try {
    const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/email/sending/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.EMAIL_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, from: { email: env.EMAIL_FROM, name: 'FinanceOS' }, subject, text, html }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function resetEmail(link) {
  const subject = 'Reset your FinanceOS password';
  const text = [
    'Someone (hopefully you) asked to reset the password for your FinanceOS account.',
    '',
    `Choose a new password here: ${link}`,
    '',
    `The link works once, for ${EMAIL_LINK_MINUTES} minutes. If you didn't ask for this, ignore this email; your password stays the same.`,
  ].join('\n');
  const html = `<p>Someone (hopefully you) asked to reset the password for your FinanceOS account.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#2f6f5e;color:#fff;text-decoration:none;font-weight:600">Choose a new password</a></p>
<p style="color:#666;font-size:13px">The link works once, for ${EMAIL_LINK_MINUTES} minutes. If you didn't ask for this, ignore this email; your password stays the same.</p>`;
  return { subject, text, html };
}

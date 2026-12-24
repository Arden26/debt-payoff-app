/**
 * Recovery codes: the free way back in after a forgotten password, with no email needed.
 *
 * - Each account has at most one code, shown once (at sign-up, after using it, or when asked for
 *   in Settings). D1 keeps only its SHA-256. 16 characters from a 30-letter alphabet (~78 bits).
 * - Using it sets a new password, signs the account out everywhere and replaces the code.
 */
import { hashToken, setPassword } from './auth.js';

/** No I, L, O, U, 0 or 1, so a code copied by hand can't be misread. */
export const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const LENGTH = 16;

const SCHEMA = `CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
)`;

const ready = new WeakSet();
export async function ensureRecoverySchema(db) {
  if (ready.has(db)) return;
  await db.prepare(SCHEMA).run();
  ready.add(db);
}

/** What the person typed, without dashes, spaces or case. */
export const normalizeCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);

export function makeCode() {
  // Skip bytes past the last full run of the alphabet, so every letter is equally likely.
  const limit = 256 - (256 % ALPHABET.length);
  let out = '';
  while (out.length < LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(LENGTH))) {
      if (b < limit && out.length < LENGTH) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out.match(/.{4}/g).join('-');
}

/** A new code for this account; any older one stops working. */
export async function newRecoveryCode(db, userId, now = Date.now()) {
  await ensureRecoverySchema(db);
  const code = makeCode();
  await db.prepare(`INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?1, ?2, ?3)
                    ON CONFLICT (user_id) DO UPDATE SET code_hash = ?2, created_at = ?3`)
    .bind(userId, await hashToken(normalizeCode(code)), now).run();
  return code;
}

export async function hasRecoveryCode(db, email) {
  await ensureRecoverySchema(db);
  const row = await db.prepare('SELECT 1 AS ok FROM recovery_codes r JOIN users u ON u.id = r.user_id WHERE u.email = ?1')
    .bind(email).first();
  return Boolean(row);
}

/**
 * Uses the code: sets the new password and ends every session, remembered device and reset link.
 * Returns the user row (id, email, username, role, session_id) or null when the code is wrong.
 * The code row is deleted first, so it can't be used twice even by two requests at once.
 */
export async function redeemRecoveryCode(db, userId, code, password) {
  await ensureRecoverySchema(db);
  const row = await db.prepare('DELETE FROM recovery_codes WHERE user_id = ?1 AND code_hash = ?2 RETURNING user_id')
    .bind(userId, await hashToken(normalizeCode(code))).first();
  if (!row) return null;
  const user = await db.prepare('SELECT id, email, username, role, session_id FROM users WHERE id = ?1').bind(userId).first();
  if (!user) return null;
  await setPassword(db, userId, password);
  await db.batch([
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?1').bind(userId),
    db.prepare('DELETE FROM known_devices WHERE user_id = ?1').bind(userId),
  ]);
  try { await db.prepare('DELETE FROM password_resets WHERE user_id = ?1').bind(userId).run(); } catch { /* no links ever made */ }
  return user;
}

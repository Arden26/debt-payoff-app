/**
 * Apple Pay taps logged by an iPhone Shortcut (Settings → Apple Pay taps).
 *
 * iOS can run a shortcut every time a Wallet card is tapped (Shortcuts → Automation →
 * Transaction). Ours sends the amount, merchant and card here with the account's tap key. The tap
 * waits in D1 `wallet_taps` until the app next opens, which turns it into a normal expense
 * (src/utils/walletTaps.js) and claims it, so it's added once even with two devices.
 *
 * The key is a random 64-hex token shown once; only its SHA-256 is kept (`wallet_keys`). It can
 * only add taps: it can't read anything. Turning taps off deletes it.
 */
import { hashToken, randomToken } from './auth.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS wallet_keys (
    user_id TEXT PRIMARY KEY,
    key_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used INTEGER,
    last_raw TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS wallet_taps (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount REAL NOT NULL,
    merchant TEXT,
    card TEXT,
    at INTEGER NOT NULL,
    claimed_at INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS wallet_taps_user ON wallet_taps (user_id, claimed_at)',
];

const ready = new WeakSet();
export async function ensureWalletSchema(db) {
  if (ready.has(db)) return;
  for (const sql of SCHEMA) await db.prepare(sql).run();
  ready.add(db);
}

export const MAX_TAPS_PER_DAY = 300;
const KEEP_CLAIMED_MS = 30 * 86400000;
const MAX_AMOUNT = 100000;

/**
 * "$4.50", "4.50 USD", "€4,50", "1,234.56", "1.234,56" → 4.5 / 1234.56. Null when there's no
 * usable amount (Wallet sometimes passes 0 or nothing).
 */
export function parseAmount(value) {
  if (typeof value === 'number') return value > 0 && value < MAX_AMOUNT ? Math.round(value * 100) / 100 : null;
  if (typeof value !== 'string') return null;
  const m = value.replace(/\s/g, '').match(/\d[\d.,]*/);
  if (!m) return null;
  let s = m[0].replace(/[.,]$/, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // The later one is the decimal mark.
    s = lastDot > lastComma ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else if (lastComma >= 0) {
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) || []).length === 1 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if ((s.match(/\./g) || []).length > 1) {
    s = s.replace(/\.(?=.*\.)/g, '');
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < MAX_AMOUNT ? Math.round(n * 100) / 100 : null;
}

const cleanText = (v, max = 80) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\ufffc]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * What the shortcut sent → { amount, merchant, card } or null. Each field may be blank when iOS
 * didn't fill it in; `raw` (the whole transaction as text) is the fallback for amount and merchant.
 */
export function readTap(body) {
  if (!body || typeof body !== 'object') return null;
  const raw = cleanText(body.raw, 300);
  const amount = parseAmount(body.amount) ?? parseAmount(raw);
  if (amount == null) return null;
  let merchant = cleanText(body.merchant);
  if (!merchant && raw) {
    // The text form puts the merchant before the amount, e.g. "Blue Bottle $4.50".
    merchant = cleanText(raw.replace(/[-+]?[$€£¥]?\s?\d[\d.,]*\s?(?:[A-Z]{3})?/g, ' ').split(/[\n,;|]/)[0], 80);
  }
  return { amount, merchant: merchant || '', card: cleanText(body.card, 60) };
}

/** A new tap key for the account (replaces any old one). Returns the key, shown only once. */
export async function createKey(db, userId, now = Date.now()) {
  const key = randomToken();
  await db.prepare(
    `INSERT INTO wallet_keys (user_id, key_hash, created_at, last_used, last_raw) VALUES (?, ?, ?, NULL, NULL)
     ON CONFLICT(user_id) DO UPDATE SET key_hash = excluded.key_hash, created_at = excluded.created_at, last_used = NULL, last_raw = NULL`,
  ).bind(userId, await hashToken(key), now).run();
  return key;
}

export async function removeKey(db, userId) {
  await db.prepare('DELETE FROM wallet_keys WHERE user_id = ?').bind(userId).run();
}

/** { on, since, lastUsed, lastSkipped } for the account. */
export async function keyStatus(db, userId) {
  const row = await db.prepare('SELECT created_at, last_used, last_raw FROM wallet_keys WHERE user_id = ?').bind(userId).first();
  if (!row) return { on: false, since: null, lastUsed: null, lastSkipped: null };
  return { on: true, since: row.created_at, lastUsed: row.last_used ?? null, lastSkipped: row.last_raw ?? null };
}

/**
 * The shortcut ran but sent no amount (a test run, or iOS left the fields blank). Remember when,
 * and what it did send (cut short), so Settings can say the shortcut works and a fix can see why.
 */
export async function noteSkipped(db, userId, body, now = Date.now()) {
  let sent = '';
  try { sent = JSON.stringify(body).slice(0, 300); } catch { /* keep blank */ }
  await db.prepare('UPDATE wallet_keys SET last_used = ?, last_raw = ? WHERE user_id = ?').bind(now, sent || '{}', userId).run();
}

/** The account a tap key belongs to, or null. */
export async function userForKey(db, key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return null;
  const row = await db.prepare('SELECT user_id FROM wallet_keys WHERE key_hash = ?').bind(await hashToken(key)).first();
  return row?.user_id ?? null;
}

/** Store one tap. Returns { id } or { error }. */
export async function addTap(db, userId, tap, now = Date.now()) {
  const today = await db.prepare('SELECT COUNT(*) AS n FROM wallet_taps WHERE user_id = ? AND at > ?')
    .bind(userId, now - 86400000).first();
  if ((today?.n ?? 0) >= MAX_TAPS_PER_DAY) return { error: 'too_many' };
  const id = `wt_${randomToken().slice(0, 20)}`;
  await db.batch([
    db.prepare('INSERT INTO wallet_taps (id, user_id, amount, merchant, card, at, claimed_at) VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .bind(id, userId, tap.amount, tap.merchant || null, tap.card || null, now),
    db.prepare('UPDATE wallet_keys SET last_used = ?, last_raw = NULL WHERE user_id = ?').bind(now, userId),
    db.prepare('DELETE FROM wallet_taps WHERE user_id = ? AND claimed_at IS NOT NULL AND claimed_at < ?')
      .bind(userId, now - KEEP_CLAIMED_MS),
  ]);
  return { id };
}

/** Taps the app hasn't added yet, oldest first. */
export async function unclaimedTaps(db, userId) {
  const { results } = await db.prepare(
    'SELECT id, amount, merchant, card, at FROM wallet_taps WHERE user_id = ? AND claimed_at IS NULL ORDER BY at LIMIT 200',
  ).bind(userId).all();
  return (results || []).map((r) => ({ id: r.id, amount: r.amount, merchant: r.merchant || '', card: r.card || '', at: r.at }));
}

/** Mark taps as added to the account's data. Only this account's ids are touched. */
export async function claimTaps(db, userId, ids, now = Date.now()) {
  const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && /^wt_[0-9a-f]{20}$/.test(id)).slice(0, 200);
  if (!clean.length) return 0;
  await db.batch(clean.map((id) => db.prepare('UPDATE wallet_taps SET claimed_at = ? WHERE id = ? AND user_id = ? AND claimed_at IS NULL')
    .bind(now, id, userId)));
  return clean.length;
}

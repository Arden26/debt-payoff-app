/**
 * Teller helpers for functions/api/teller.js.
 *
 * Teller (https://teller.io) connects banks like Plaid: the person taps Connect, picks their
 * bank and logs in inside Teller's own window. Its development environment uses real bank data
 * for free, capped at 100 bank logins (enrollments) ever, which suits an invite-only app.
 *
 * Teller's API needs a client certificate (mTLS). Pages Functions can't hold one, so calls go
 * through the small `financeos-teller` Worker (workers/teller-proxy) bound as TELLER_PROXY; that
 * Worker has the certificate binding and no public URL.
 *
 * Access tokens are stored encrypted in D1 and never sent back to the browser.
 */

export const TELLER_API = 'https://api.teller.io';
export const TELLER_ENVS = new Set(['sandbox', 'development', 'production']);
export const MAX_ENROLLMENTS_PER_SCOPE = 8;
export const TELLER_PRODUCTS = ['transactions', 'balance'];
const FIRST_SYNC_COUNT = 500;
const OVERLAP_DAYS = 10;

export function tellerEnv(env) {
  const e = String(env.TELLER_ENV || 'development').trim().toLowerCase();
  return TELLER_ENVS.has(e) ? e : 'development';
}

export function tellerConfigured(env) {
  return Boolean(env.TELLER_APP_ID && env.TELLER_PROXY && typeof env.TELLER_PROXY.fetch === 'function');
}

export class TellerError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

/** GET a Teller API path through the mTLS proxy, with the enrollment's access token. */
export async function tellerGet(env, accessToken, path, query = {}) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const url = `${TELLER_API}${path}${qs.toString() ? `?${qs}` : ''}`;
  const res = await env.TELLER_PROXY.fetch(url, {
    headers: { Authorization: `Basic ${btoa(`${accessToken}:`)}`, Accept: 'application/json' },
  });
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const code = body?.error?.code || `http_${res.status}`;
    throw new TellerError(code, res.status, body?.error?.message);
  }
  return body;
}

/** Disconnected enrollments: the person has to log in again (Connect in repair mode). */
export const needsRelink = (err) => err instanceof TellerError
  && (String(err.code).startsWith('enrollment.disconnected') || err.status === 403);

// ── Mapping Teller data into the shape /api/plaid sync returns ────────────────

const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
const clip = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

export function pickAccount(a, balances) {
  const type = a.type === 'credit' ? 'credit' : 'depository';
  const ledger = num(balances?.ledger);
  const available = num(balances?.available);
  return {
    id: `tl_${a.id}`,
    name: clip(a.name, 80) || 'Account',
    shortName: clip(a.name, 60) || null,
    mask: clip(a.last_four, 8) || null,
    type,
    subtype: clip(a.subtype, 40) || null,
    // Like Plaid: what you owe on a card is a positive balance.
    balance: Number.isFinite(ledger) ? round2(type === 'credit' ? Math.abs(ledger) : ledger) : null,
    available: Number.isFinite(available) ? round2(available) : null,
    limit: null,
    institution: clip(a.institution?.name, 80) || null,
  };
}

/**
 * Teller signs amounts per bank; on cards a purchase can come through positive or negative.
 * Decide per account from its card purchases: if most are negative, negative means money out.
 */
export function outflowSign(transactions, accountType) {
  if (accountType !== 'credit') return -1;
  let neg = 0;
  let pos = 0;
  for (const t of transactions) {
    if (t.type !== 'card_payment' && t.details?.category === 'income') continue;
    if (/(payment|thank you|autopay)/i.test(t.description || '')) continue;
    const n = num(t.amount);
    if (n < 0) neg++; else if (n > 0) pos++;
  }
  return pos > neg ? 1 : -1;
}

const CATEGORY = {
  dining: 'FOOD_AND_DRINK', bar: 'FOOD_AND_DRINK', groceries: 'FOOD_AND_DRINK',
  shopping: 'GENERAL_MERCHANDISE', clothing: 'GENERAL_MERCHANDISE', electronics: 'GENERAL_MERCHANDISE', general: 'GENERAL_MERCHANDISE', office: 'GENERAL_MERCHANDISE',
  transport: 'TRANSPORTATION', transportation: 'TRANSPORTATION', fuel: 'TRANSPORTATION',
  accommodation: 'TRAVEL', entertainment: 'ENTERTAINMENT', sport: 'ENTERTAINMENT',
  health: 'MEDICAL', utilities: 'RENT_AND_UTILITIES', phone: 'RENT_AND_UTILITIES', home: 'HOME_IMPROVEMENT',
  loan: 'LOAN_PAYMENTS', insurance: 'GENERAL_SERVICES', service: 'GENERAL_SERVICES', education: 'GENERAL_SERVICES',
  software: 'GENERAL_SERVICES', advertising: 'GENERAL_SERVICES', tax: 'GOVERNMENT_AND_NON_PROFIT', charity: 'GOVERNMENT_AND_NON_PROFIT',
  income: 'INCOME', investment: 'TRANSFER_OUT',
};
const DETAILED = { groceries: 'FOOD_AND_DRINK_GROCERIES', fuel: 'TRANSPORTATION_GAS', software: 'ENTERTAINMENT_TV_AND_MOVIES' };
const CARD_PAYMENT_OUT = /(credit ?card|card) ?(payment|pmt)|crd ?pmt|cardmember|applecard|apple card|capital one.*(pmt|payment|mobile)|discover.*(pmt|payment)|chase.*(epay|autopay|credit crd)|amex.*(epay|payment)|citi.*(autopay|payment)|ba electronic payment|synchrony.*(pmt|payment)/i;

export function pickTransaction(t, account, sign) {
  const raw = num(t.amount);
  if (!Number.isFinite(raw) || !t.id || !/^\d{4}-\d{2}-\d{2}/.test(t.date || '')) return null;
  const out = raw * sign > 0; // money out of the account
  const amount = round2(out ? Math.abs(raw) : -Math.abs(raw)); // Plaid's sign: positive = out
  const cat = t.details?.category || null;
  const text = `${t.details?.counterparty?.name || ''} ${t.description || ''}`;
  let category = cat ? CATEGORY[cat] || null : null;
  let detailed = cat ? DETAILED[cat] || null : null;
  if (cat === 'income' && !out) detailed = /(payroll|salary|direct dep|dir dep)/i.test(text) ? 'INCOME_WAGES' : null;
  if (!out && account.type === 'credit' && /(payment|thank you|autopay)/i.test(text)) category = 'LOAN_PAYMENTS';
  if (out && account.type === 'depository' && CARD_PAYMENT_OUT.test(text)) { category = 'LOAN_PAYMENTS'; detailed = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'; }
  const details = {
    merchant: clip(t.details?.counterparty?.name, 80),
    description: clip(t.description, 200),
    bankCategory: clip(cat, 40),
    counterpartyType: clip(t.details?.counterparty?.type, 40),
    paymentMethod: clip(t.type, 40),
  };
  for (const k of Object.keys(details)) if (details[k] === undefined) delete details[k];
  return {
    id: `tl_${t.id}`,
    accountId: account.id,
    accountType: account.type,
    amount,
    date: t.date.slice(0, 10),
    name: clip(t.details?.counterparty?.name, 80) || clip(t.description, 80) || 'Transaction',
    rawName: clip(t.description, 200) || null,
    pending: t.status === 'pending',
    category,
    detailed,
    details,
  };
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Everything new for one enrollment: accounts, balances and posted transactions since a few
 * days before the last good sync (or the latest 500 per account the first time).
 * One account failing (closed: 410) doesn't stop the rest.
 */
export async function syncEnrollment(env, accessToken, { lastGood = null, now = Date.now() } = {}) {
  const list = await tellerGet(env, accessToken, '/accounts');
  const accounts = [];
  const added = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (a.status && a.status !== 'open') continue;
    let balances = null;
    try { balances = await tellerGet(env, accessToken, `/accounts/${a.id}/balances`); } catch (err) {
      if (needsRelink(err)) throw err;
    }
    const acct = pickAccount(a, balances);
    accounts.push(acct);
    let txns = [];
    try {
      txns = await tellerGet(env, accessToken, `/accounts/${a.id}/transactions`,
        lastGood ? { start_date: isoDay(lastGood - OVERLAP_DAYS * 86400000) } : { count: FIRST_SYNC_COUNT });
    } catch (err) {
      if (needsRelink(err)) throw err;
      if (err instanceof TellerError && err.status === 410) continue;
      throw err;
    }
    const posted = (Array.isArray(txns) ? txns : []).filter((t) => t.status !== 'pending');
    const sign = outflowSign(posted, acct.type);
    for (const t of posted) {
      const tx = pickTransaction(t, acct, sign);
      if (tx) added.push(tx);
    }
  }
  return { added, modified: [], removed: [], accounts, now };
}

// ── Storage ───────────────────────────────────────────────────────────────────

export const SCHEMA = `CREATE TABLE IF NOT EXISTS teller_enrollments (
  link_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  env TEXT NOT NULL,
  enrollment_id TEXT NOT NULL,
  token TEXT NOT NULL,
  institution TEXT,
  last_good INTEGER,
  created_at INTEGER NOT NULL
)`;

const schemaReady = new WeakSet();
export async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db.prepare(SCHEMA).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS teller_enrollments_scope ON teller_enrollments (scope)').run();
  schemaReady.add(db);
}

export async function countEnrollments(db, scope) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM teller_enrollments WHERE scope = ?1').bind(scope).first();
  return row?.n ?? 0;
}

/** All enrollments made so far in this Teller environment (development caps them at 100, ever). */
export async function countAllEnrollments(db, envName) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM teller_enrollments WHERE env = ?1').bind(envName).first();
  return row?.n ?? 0;
}

export async function findByEnrollment(db, scope, enrollmentId) {
  return db.prepare('SELECT link_id FROM teller_enrollments WHERE scope = ?1 AND enrollment_id = ?2').bind(scope, enrollmentId).first();
}

export async function saveEnrollment(db, row) {
  await db.prepare(`INSERT INTO teller_enrollments (link_id, scope, env, enrollment_id, token, institution, created_at)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                    ON CONFLICT (link_id) DO UPDATE SET token = ?5, institution = ?6`)
    .bind(row.linkId, row.scope, row.env, row.enrollmentId, row.token, row.institution ?? null, Date.now()).run();
}

export async function getEnrollment(db, scope, linkId, envName) {
  return db.prepare('SELECT link_id, enrollment_id, token, institution, last_good FROM teller_enrollments WHERE link_id = ?1 AND scope = ?2 AND env = ?3')
    .bind(linkId, scope, envName).first();
}

export async function markGood(db, linkId, at) {
  await db.prepare('UPDATE teller_enrollments SET last_good = ?2 WHERE link_id = ?1').bind(linkId, at).run();
}

export async function deleteEnrollment(db, scope, linkId) {
  await db.prepare('DELETE FROM teller_enrollments WHERE link_id = ?1 AND scope = ?2').bind(linkId, scope).run();
}

// ── Token sealing (AES-GCM, key TELLER_TOKEN_KEY or SUPABASE_KEY) ─────────────

async function sealKey(env, scope) {
  const secret = env.TELLER_TOKEN_KEY || env.SUPABASE_KEY;
  if (!secret) throw new TellerError('not_configured', 503);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(`financeos-teller:${scope}`), info: new Uint8Array() },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

export async function seal(env, scope, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env, scope), new TextEncoder().encode(text));
  return `v1.${b64(iv)}.${b64(sealed)}`;
}

export async function unseal(env, scope, stored) {
  const [v, iv, data] = String(stored).split('.');
  if (v !== 'v1' || !iv || !data) throw new Error('bad format');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await sealKey(env, scope), unb64(data));
  return new TextDecoder().decode(plain);
}

export async function tellerScope(sessionId) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`financeos-teller:${sessionId}`));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

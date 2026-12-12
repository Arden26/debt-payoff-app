/**
 * SimpleFIN Bridge helpers for functions/api/simplefin.js.
 *
 * SimpleFIN Bridge (https://bridge.simplefin.org) is a flat-fee, read-only bank data service:
 * the person pays the Bridge ($15/year for up to 25 banks), links their banks there, and gives
 * this app a one-time setup token. The token is claimed once for an access URL (Basic Auth in
 * the URL), which is stored encrypted in D1 and never sent to the browser.
 *
 * Rules from the Bridge's developer guide: at most ~24 requests a day per token (the Bridge
 * refreshes banks about once a day), at most 90 days per request, overlap windows by a few days.
 */

export const SIMPLEFIN_HOST_RE = /(^|\.)simplefin\.org$/i;
export const MIN_FETCH_GAP_MS = 60 * 60 * 1000; // ≤ 24 requests a day, as the Bridge asks
export const MAX_RANGE_DAYS = 90;
export const OVERLAP_DAYS = 5;
export const MAX_LINKS_PER_SCOPE = 3; // one Bridge token covers up to 25 banks already
const DAY = 86400000;

export class SimplefinError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

/** A URL we're willing to call: https on a simplefin.org host only (no SSRF to anywhere else). */
export function safeSimplefinUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (u.protocol !== 'https:' || !SIMPLEFIN_HOST_RE.test(u.hostname)) return null;
  return u;
}

/** Setup token (base64 of the claim URL) → claim URL, or null when it isn't one. */
export function claimUrlFromToken(token) {
  const t = String(token || '').trim();
  if (!t || t.length > 2000) return null;
  // People sometimes paste the claim URL itself.
  if (/^https:\/\//i.test(t)) return safeSimplefinUrl(t);
  let decoded;
  try { decoded = atob(t.replace(/-/g, '+').replace(/_/g, '/')); } catch { return null; }
  return safeSimplefinUrl(decoded);
}

/** Claim a setup token once for an access URL. A used or unknown token answers 403. */
export async function claimToken(token, fetchImpl = fetch) {
  const claim = claimUrlFromToken(token);
  if (!claim) throw new SimplefinError('bad_token', 400);
  const res = await fetchImpl(claim.toString(), { method: 'POST', headers: { 'Content-Length': '0' } });
  if (res.status === 403) throw new SimplefinError('token_used', 403);
  if (!res.ok) throw new SimplefinError('bridge_error', 502);
  const access = safeSimplefinUrl(await res.text());
  if (!access || !access.username) throw new SimplefinError('bridge_error', 502);
  return access.toString();
}

/** GET {access}/accounts with Basic Auth taken out of the URL. */
export async function fetchAccounts(accessUrl, { startDate, endDate, balancesOnly = false } = {}, fetchImpl = fetch) {
  const u = safeSimplefinUrl(accessUrl);
  if (!u || !u.username) throw new SimplefinError('bad_access', 500);
  const auth = btoa(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`);
  u.username = '';
  u.password = '';
  const base = u.toString().replace(/\/$/, '');
  const qs = new URLSearchParams({ version: '2' });
  if (startDate) qs.set('start-date', String(Math.floor(startDate / 1000)));
  if (endDate) qs.set('end-date', String(Math.floor(endDate / 1000)));
  if (balancesOnly) qs.set('balances-only', '1');
  const res = await fetchImpl(`${base}/accounts?${qs}`, { headers: { Authorization: `Basic ${auth}` } });
  if (res.status === 402) throw new SimplefinError('payment_required', 402);
  if (res.status === 403) throw new SimplefinError('access_revoked', 403);
  if (!res.ok) throw new SimplefinError('bridge_error', 502);
  try { return await res.json(); } catch { throw new SimplefinError('bridge_error', 502); }
}

// ── Mapping SimpleFIN data into the same shape /api/plaid sync returns ────────

const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));
const clip = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** SimpleFIN has no account type; guess it from the name and the balance's sign. */
export function guessAccountType(acct) {
  const name = `${acct?.name || ''}`.toLowerCase();
  if (/(credit|card|visa|mastercard|amex|american express|discover|sapphire|freedom|quicksilver|venture|platinum|cash rewards|customized cash)/.test(name)) return 'credit';
  if (/(loan|mortgage|auto|student|heloc|line of credit|klarna|affirm|afterpay)/.test(name)) return 'loan';
  if (/(brokerage|ira|401k|403b|invest|roth|stock|crypto)/.test(name)) return 'investment';
  return 'depository';
}

export function pickAccount(acct, conn) {
  const type = guessAccountType(acct);
  const bal = num(acct.balance);
  const avail = num(acct['available-balance']);
  const owed = type === 'credit' || type === 'loan';
  return {
    id: `sf_${acct.id}`,
    name: clip(acct.name, 80) || 'Account',
    shortName: clip(acct.name, 60) || null,
    mask: (String(acct.name || '').match(/(\d{4})\D*$/) || [])[1] || null,
    type,
    subtype: null,
    // Like Plaid: what you owe is a positive balance on cards and loans.
    balance: Number.isFinite(bal) ? round2(owed ? Math.abs(bal) : bal) : null,
    available: Number.isFinite(avail) ? round2(avail) : null,
    limit: null,
    institution: clip(conn?.name, 80) || null,
  };
}

const CARD_PAYMENT_OUT = /(credit ?card|card) ?(payment|pmt)|crd ?pmt|cardmember|applecard|apple card|capital one.*(pmt|payment|mobile)|discover.*(pmt|payment)|chase.*(epay|autopay|credit crd)|amex.*(epay|payment)|citi.*(autopay|payment)|bk of amer.*visa|ba electronic payment|synchrony.*(pmt|payment)/i;
const PAYMENT_IN = /(payment|thank you|autopay|pymt|pmt)/i;
const PAYROLL = /(payroll|direct dep|dir dep|salary|paycheck|adp|gusto|paychex)/i;
const INTEREST = /(interest paid|interest earned|int earned|dividend)/i;

/** Plaid-like category hints from the bank's text, so the app's existing rules keep working. */
export function guessCategory(text, accountType, moneyIn) {
  if (moneyIn && (accountType === 'credit' || accountType === 'loan') && PAYMENT_IN.test(text)) {
    return { category: 'LOAN_PAYMENTS', detailed: null };
  }
  if (!moneyIn && accountType === 'depository' && CARD_PAYMENT_OUT.test(text)) {
    return { category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' };
  }
  if (moneyIn && PAYROLL.test(text)) return { category: 'INCOME', detailed: 'INCOME_WAGES' };
  if (moneyIn && INTEREST.test(text)) return { category: 'INCOME', detailed: 'INCOME_INTEREST_EARNED' };
  return { category: null, detailed: null };
}

const isoDay = (secs) => new Date(secs * 1000).toISOString().slice(0, 10);

export function pickTransaction(t, account) {
  const amount = num(t.amount);
  if (!Number.isFinite(amount) || !t.id) return null;
  const posted = Number(t.posted) || 0;
  const when = posted || Number(t.transacted_at) || 0;
  if (!when) return null;
  const moneyIn = amount > 0; // SimpleFIN: positive = deposit
  const text = `${t.payee || ''} ${t.description || ''} ${t.memo || ''}`;
  const { category, detailed } = guessCategory(text, account.type, moneyIn);
  const details = {
    description: clip(t.description, 200),
    merchant: clip(t.payee, 80),
    authorizedDate: t.transacted_at && posted && isoDay(t.transacted_at) !== isoDay(posted) ? isoDay(t.transacted_at) : undefined,
  };
  for (const k of Object.keys(details)) if (details[k] === undefined) delete details[k];
  return {
    id: `sf_${account.id.slice(3)}_${t.id}`.slice(0, 200),
    accountId: account.id,
    accountType: account.type,
    amount: round2(-amount), // Plaid's sign: positive = money out
    date: isoDay(when),
    name: clip(t.payee, 80) || clip(t.description, 80) || 'Transaction',
    rawName: clip(t.description, 200) || null,
    pending: Boolean(t.pending) || !posted,
    category,
    detailed,
    details,
  };
}

/** Bridge errors → one message for the person, and whether they must fix something at the Bridge. */
export function pickErrors(set) {
  const list = Array.isArray(set?.errlist) ? set.errlist : [];
  const legacy = Array.isArray(set?.errors) ? set.errors.filter((e) => typeof e === 'string') : [];
  const messages = [...list.map((e) => clip(e?.msg, 200)).filter(Boolean), ...legacy.map((e) => clip(e, 200))];
  const needsLogin = list.some((e) => /auth/.test(String(e?.code || ''))) || legacy.some((e) => /(log ?in|authenticat|credentials|reconnect)/i.test(e));
  return { messages: [...new Set(messages)].slice(0, 5), needsLogin };
}

/** One /accounts response → the result shape the app already applies for Plaid. */
export function shapeAccountSet(set) {
  const conns = new Map((set?.connections || []).map((c) => [c.conn_id, c]));
  const accounts = [];
  const added = [];
  for (const a of set?.accounts || []) {
    if (!a?.id) continue;
    const conn = conns.get(a.conn_id) || a.org || null;
    const acct = pickAccount(a, conn);
    accounts.push(acct);
    for (const t of a.transactions || []) {
      const tx = pickTransaction(t, acct);
      if (tx && !tx.pending) added.push(tx);
    }
  }
  const institutions = [...new Set(accounts.map((a) => a.institution).filter(Boolean))];
  return { added, modified: [], removed: [], accounts, institutions, ...pickErrors(set) };
}

/** The window to ask for: from a few days before the last good fetch, at most 90 days back. */
export function fetchWindow(lastGood, now = Date.now()) {
  const earliest = now - (MAX_RANGE_DAYS - 1) * DAY;
  const from = lastGood ? Math.max(earliest, lastGood - OVERLAP_DAYS * DAY) : earliest;
  return { startDate: from, endDate: now + DAY };
}

// ── Storage ───────────────────────────────────────────────────────────────────

export const SCHEMA = `CREATE TABLE IF NOT EXISTS simplefin_links (
  link_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  access TEXT NOT NULL,
  label TEXT,
  last_fetch INTEGER,
  last_good INTEGER,
  created_at INTEGER NOT NULL
)`;

const schemaReady = new WeakSet();
export async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db.prepare(SCHEMA).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS simplefin_links_scope ON simplefin_links (scope)').run();
  schemaReady.add(db);
}

export async function countLinks(db, scope) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM simplefin_links WHERE scope = ?1').bind(scope).first();
  return row?.n ?? 0;
}

export async function saveLink(db, { linkId, scope, access, label }) {
  await db.prepare(`INSERT INTO simplefin_links (link_id, scope, access, label, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(linkId, scope, access, label ?? null, Date.now()).run();
}

export async function getLink(db, scope, linkId) {
  return db.prepare('SELECT link_id, access, label, last_fetch, last_good FROM simplefin_links WHERE link_id = ?1 AND scope = ?2')
    .bind(linkId, scope).first();
}

export async function markFetch(db, linkId, { good, at = Date.now() }) {
  if (good) {
    await db.prepare('UPDATE simplefin_links SET last_fetch = ?2, last_good = ?2 WHERE link_id = ?1').bind(linkId, at).run();
  } else {
    await db.prepare('UPDATE simplefin_links SET last_fetch = ?2 WHERE link_id = ?1').bind(linkId, at).run();
  }
}

export async function deleteLink(db, scope, linkId) {
  await db.prepare('DELETE FROM simplefin_links WHERE link_id = ?1 AND scope = ?2').bind(linkId, scope).run();
}

/**
 * Access URLs are sealed with AES-GCM. Key: SIMPLEFIN_TOKEN_KEY if set, else SUPABASE_KEY
 * (always present in production). Rotating that key means reconnecting SimpleFIN.
 */
async function sealKey(env, scope) {
  const secret = env.SIMPLEFIN_TOKEN_KEY || env.SUPABASE_KEY;
  if (!secret) throw new SimplefinError('not_configured', 503);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(`financeos-simplefin:${scope}`), info: new Uint8Array() },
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

export async function simplefinScope(sessionId) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`financeos-simplefin:${sessionId}`));
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

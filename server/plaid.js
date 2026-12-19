/**
 * Plaid helpers for functions/api/plaid.js.
 *
 * Security model:
 * - Read-only products only (transactions, liabilities). Nothing here can move money.
 * - Plaid access tokens never leave the server. They are stored in D1 encrypted with AES-GCM,
 *   keyed per sync code (the scope hash), and every call checks the item belongs to that scope.
 * - The browser only ever sees item ids, account names/masks, balances and transactions.
 */

export const PLAID_HOSTS = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
};

export const MAX_ITEMS_PER_SCOPE = 10; // matches Plaid's free Trial plan
const SYNC_PAGE_SIZE = 500;
const MAX_SYNC_PAGES = 8; // up to 4,000 changes per request; the client asks again if hasMore

export function plaidEnv(env) {
  const name = String(env.PLAID_ENV || 'sandbox').trim().toLowerCase();
  return PLAID_HOSTS[name] ? name : null;
}

export function plaidConfigured(env) {
  return Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET && plaidEnv(env));
}

/**
 * Plaid charges the app owner for every connected bank, so direct bank connections are limited
 * to the admin account (ADMIN_EMAIL) plus any emails listed in PLAID_ALLOWED_EMAILS
 * (comma-separated). Everyone else adds bank data by importing a CSV from their bank.
 */
export function plaidAllowedEmails(env) {
  return String(env.PLAID_ALLOWED_EMAILS || '')
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function plaidAllowed(env, account) {
  if (!account) return false;
  if (account.role === 'admin') return true;
  const email = String(account.email || '').trim().toLowerCase();
  if (!email) return false;
  if (env.ADMIN_EMAIL && String(env.ADMIN_EMAIL).trim().toLowerCase() === email) return true;
  return plaidAllowedEmails(env).includes(email);
}

export class PlaidError extends Error {
  constructor(body, status) {
    super(body?.error_message || `Plaid HTTP ${status}`);
    this.code = body?.error_code || 'PLAID_ERROR';
    this.type = body?.error_type || 'API_ERROR';
    this.display = body?.display_message || null;
    this.status = status;
  }
}

/** POST to the Plaid API with the app's credentials. Throws PlaidError on any Plaid error. */
export async function plaidCall(env, path, body, fetchImpl = fetch) {
  const host = PLAID_HOSTS[plaidEnv(env)];
  const res = await fetchImpl(`${host}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Plaid-Version': '2020-09-14' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok || data?.error_code) throw new PlaidError(data, res.status);
  return data;
}

// ── Token encryption ──────────────────────────────────────────────────────────

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

/**
 * AES-GCM key derived (HKDF) from PLAID_TOKEN_KEY if set, else from PLAID_SECRET.
 * Plaid tokens only work with the secret they were issued under anyway, so tying the
 * key to it costs nothing; set PLAID_TOKEN_KEY to be able to rotate the secret separately.
 */
async function tokenKey(env, scope) {
  const material = new TextEncoder().encode(env.PLAID_TOKEN_KEY || env.PLAID_SECRET);
  const base = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode(`financeos-plaid:${scope}`), info: new Uint8Array() },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptToken(env, scope, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await tokenKey(env, scope);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
  return `v1.${b64(iv)}.${b64(sealed)}`;
}

export async function decryptToken(env, scope, stored) {
  const [version, iv, sealed] = String(stored).split('.');
  if (version !== 'v1' || !iv || !sealed) throw new Error('bad token format');
  const key = await tokenKey(env, scope);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(sealed));
  return new TextDecoder().decode(plain);
}

/** Never store the sync code itself; the scope is a one-way hash of it. */
export async function plaidScope(sessionId) {
  const bytes = new TextEncoder().encode(`financeos-plaid:${sessionId}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Storage ───────────────────────────────────────────────────────────────────

export const SCHEMA = `CREATE TABLE IF NOT EXISTS plaid_items (
  item_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  env TEXT NOT NULL,
  token TEXT NOT NULL,
  institution TEXT,
  created_at INTEGER NOT NULL
)`;

const schemaReady = new WeakSet(); // per database binding
export async function ensureSchema(db) {
  if (schemaReady.has(db)) return;
  await db.prepare(SCHEMA).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS plaid_items_scope ON plaid_items (scope)').run();
  schemaReady.add(db);
}

export async function countItems(db, scope) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM plaid_items WHERE scope = ?1').bind(scope).first();
  return row?.n ?? 0;
}

export async function saveItem(db, { itemId, scope, env, token, institution }) {
  await db
    .prepare(`INSERT INTO plaid_items (item_id, scope, env, token, institution, created_at)
              VALUES (?1, ?2, ?3, ?4, ?5, ?6)
              ON CONFLICT (item_id) DO UPDATE SET token = ?4, institution = ?5`)
    .bind(itemId, scope, env, token, institution ?? null, Date.now())
    .run();
}

/** The item only if it belongs to this scope and was created in the current Plaid environment. */
export async function getItem(db, scope, itemId, env) {
  return db
    .prepare('SELECT item_id, token, institution FROM plaid_items WHERE item_id = ?1 AND scope = ?2 AND env = ?3')
    .bind(itemId, scope, env)
    .first();
}

export async function deleteItem(db, scope, itemId) {
  await db.prepare('DELETE FROM plaid_items WHERE item_id = ?1 AND scope = ?2').bind(itemId, scope).run();
}

// ── Response shaping (only what the app needs reaches the browser) ────────────

const round2 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

export function pickAccount(a) {
  return {
    id: a.account_id,
    name: a.official_name || a.name || 'Account',
    shortName: a.name || null,
    mask: a.mask || null,
    type: a.type || 'other',
    subtype: a.subtype || null,
    balance: round2(a.balances?.current),
    available: round2(a.balances?.available),
    limit: round2(a.balances?.limit),
  };
}

export function pickTransaction(t, accountTypes = {}) {
  return {
    id: t.transaction_id,
    accountId: t.account_id,
    accountType: accountTypes[t.account_id] || null,
    amount: round2(t.amount), // Plaid: positive = money out, negative = money in
    date: t.date,
    name: t.merchant_name || t.name || 'Transaction',
    rawName: t.name || null,
    pending: Boolean(t.pending),
    // When a pending charge posts, Plaid removes the pending one and adds this, pointing back.
    pendingId: t.pending_transaction_id || null,
    category: t.personal_finance_category?.primary || null,
    detailed: t.personal_finance_category?.detailed || null,
    details: pickDetails(t),
  };
}

const str = (v, max = 120) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/**
 * The extra facts a bank sends with each transaction, trimmed to what helps a person read their
 * activity (and the category suggestions). Empty values are left out to keep saved data small.
 * Account and routing numbers, coordinates and logos never leave the server.
 */
export function pickDetails(t) {
  const loc = t.location || {};
  const meta = t.payment_meta || {};
  const pfc = t.personal_finance_category || {};
  // The counterparty Plaid is most sure about: usually the merchant, or the app that paid it.
  const parties = Array.isArray(t.counterparties) ? t.counterparties.filter(Boolean) : [];
  const party = parties.find((c) => c.type === 'merchant') || parties[0] || {};
  // Square, PayPal, Venmo, Amazon Marketplace…: how it was paid, when that isn't the merchant.
  const via = parties.find((c) => c !== party && ['payment_app', 'payment_terminal', 'marketplace'].includes(c.type));
  const channel = ['online', 'in store', 'other'].includes(t.payment_channel) ? t.payment_channel : undefined;
  const out = {
    merchant: str(t.merchant_name, 80) || str(party.name, 80),
    description: str(t.original_description, 200) || str(t.name, 200),
    bankCategory: str(pfc.primary, 60),
    bankDetailed: str(pfc.detailed, 80),
    bankConfidence: str(pfc.confidence_level, 20),
    paymentChannel: channel,
    counterpartyType: str(party.type, 40),
    paidVia: str(via?.name, 60),
    website: str(t.website, 100) || str(party.website, 100),
    authorizedDate: /^\d{4}-\d{2}-\d{2}$/.test(t.authorized_date || '') && t.authorized_date !== t.date ? t.authorized_date : undefined,
    city: str(loc.city, 60),
    region: str(loc.region, 40),
    country: str(loc.country, 10),
    paymentMethod: str(meta.payment_method, 40),
    paymentProcessor: str(meta.payment_processor, 40),
    checkNumber: str(t.check_number, 20),
    currency: t.iso_currency_code && t.iso_currency_code !== 'USD' ? str(t.iso_currency_code, 5) : str(t.unofficial_currency_code, 10),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Flatten /liabilities/get into { [accountId]: { apr, minPayment, dueDate } }. */
export function pickLiabilities(liabilities) {
  const out = {};
  for (const c of liabilities?.credit || []) {
    const aprs = c.aprs || [];
    const purchase = aprs.find((a) => a.apr_type === 'purchase_apr') || aprs[0];
    out[c.account_id] = {
      apr: round2(purchase?.apr_percentage),
      minPayment: round2(c.minimum_payment_amount),
      dueDate: c.next_payment_due_date || null,
    };
  }
  for (const s of liabilities?.student || []) {
    out[s.account_id] = {
      apr: round2(s.interest_rate_percentage),
      minPayment: round2(s.minimum_payment_amount),
      dueDate: s.next_payment_due_date || null,
    };
  }
  for (const m of liabilities?.mortgage || []) {
    out[m.account_id] = {
      apr: round2(m.interest_rate?.percentage),
      minPayment: round2(m.next_monthly_payment),
      dueDate: m.next_payment_due_date || null,
    };
  }
  return out;
}

/**
 * Pull everything since `cursor` with /transactions/sync, following has_more.
 * If Plaid reports the data changed mid-pagination, start again from the original cursor.
 */
export async function syncTransactions(env, accessToken, cursor, fetchImpl = fetch) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const added = [];
    const modified = [];
    const removed = [];
    let accounts = [];
    let next = cursor || '';
    let hasMore = true;
    let pages = 0;
    let status = null;
    try {
      while (hasMore && pages < MAX_SYNC_PAGES) {
        const page = await plaidCall(env, '/transactions/sync', {
          access_token: accessToken,
          cursor: next || undefined,
          count: SYNC_PAGE_SIZE,
          // The bank's own text for each line (e.g. "SQ *BLUE BOTTLE 0423 OAKLAND CA").
          options: { include_original_description: true },
        }, fetchImpl);
        added.push(...(page.added || []));
        modified.push(...(page.modified || []));
        removed.push(...(page.removed || []).map((r) => r.transaction_id));
        if (page.accounts?.length) accounts = page.accounts;
        status = page.transactions_update_status || status;
        next = page.next_cursor;
        hasMore = Boolean(page.has_more);
        pages++;
      }
    } catch (err) {
      if (err instanceof PlaidError && err.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' && attempt === 0) continue;
      throw err;
    }
    const types = Object.fromEntries(accounts.map((a) => [a.account_id, a.type]));
    return {
      added: added.map((t) => pickTransaction(t, types)),
      modified: modified.map((t) => pickTransaction(t, types)),
      removed,
      accounts: accounts.map(pickAccount),
      nextCursor: next,
      hasMore,
      status,
    };
  }
  throw new PlaidError({ error_code: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' }, 409);
}

/** Codes that mean "the person needs to log in to their bank again" (Link update mode). */
export const RELINK_CODES = new Set([
  'ITEM_LOGIN_REQUIRED', 'PENDING_EXPIRATION', 'PENDING_DISCONNECT', 'ACCESS_NOT_GRANTED', 'NO_ACCOUNTS',
]);

/**
 * How healthy the bank link is at Plaid (/item/get, free). /transactions/sync keeps answering
 * with old data when Plaid can no longer reach the bank, so this is how a quiet break shows up.
 */
export const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
export function pickHealth(res, now = Date.now()) {
  const item = res?.item || {};
  const tx = res?.status?.transactions || {};
  const lastUpdate = tx.last_successful_update ? Date.parse(tx.last_successful_update) : null;
  const lastFailed = tx.last_failed_update ? Date.parse(tx.last_failed_update) : null;
  const errorCode = item.error?.error_code || null;
  const failingSince = lastFailed && (!lastUpdate || lastFailed > lastUpdate) ? lastFailed : null;
  return {
    errorCode,
    errorMessage: item.error?.display_message || null,
    lastUpdate: Number.isFinite(lastUpdate) ? lastUpdate : null,
    failingSince: Number.isFinite(failingSince) ? failingSince : null,
    consentExpires: item.consent_expiration_time ? Date.parse(item.consent_expiration_time) || null : null,
    needsLogin: Boolean(errorCode && RELINK_CODES.has(errorCode)),
    stale: Boolean(lastUpdate && now - lastUpdate > STALE_AFTER_MS),
  };
}

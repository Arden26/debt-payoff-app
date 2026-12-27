/**
 * POST /api/plaid  — bank connections through Plaid (read-only).
 * Body: { sessionId, action, ... }
 *
 *   config      {}                         → { cap, used, remaining }  (bank links left on the plan)
 *   link_token  { itemId? }                 → { linkToken }   (itemId = reconnect that bank)
 *   exchange    { publicToken, institution } → { itemId, institution }
 *   sync        { itemId, cursor, liabilities?, balances?, refresh? } → { added, modified, removed, accounts, nextCursor, hasMore, liabilities? }
 *   remove      { itemId }                   → { ok }
 *
 * Only accounts with 'plaid' access (server/access.js: the owner, and whoever they switch on) can connect or
 * sync banks; everyone else gets 403 { error: 'plaid_not_allowed' } and imports CSVs instead.
 * Anyone can still `remove` a connection they already have, since that only stops costs.
 *
 * Needs secrets PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV (sandbox | production) and the
 * USAGE_DB D1 binding. Access tokens are stored encrypted and never sent to the browser.
 */
import {
  plaidConfigured, plaidEnv, plaidCall, PlaidError, RELINK_CODES, MAX_ITEMS_PER_SCOPE,
  encryptToken, decryptToken, plaidScope, ensureSchema, countItems, saveItem, getItem, deleteItem,
  syncTransactions, pickLiabilities, pickHealth, pickAccount,
} from '../../server/plaid.js';
import { mayUse } from '../../server/access.js';
import { limitStatus, countNew } from '../../server/bankLimits.js';

const MAX_BODY = 8 * 1024;
const PROD_ORIGIN = 'https://debt-payoff-app.pages.dev';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && /^[\w-]+$/.test(v);

/** Only send a redirect URI that is registered in the Plaid dashboard. */
function redirectUri(env, request) {
  if (env.PLAID_REDIRECT_URI) return env.PLAID_REDIRECT_URI;
  const origin = new URL(request.url).origin;
  return origin === PROD_ORIGIN ? `${PROD_ORIGIN}/plaid-oauth` : undefined;
}

function plaidFailure(err) {
  if (err instanceof PlaidError) {
    if (RELINK_CODES.has(err.code)) return json({ error: 'relink', code: err.code, message: err.display }, 409);
    if (err.code === 'PRODUCT_NOT_READY') return json({ error: 'not_ready' }, 202);
    if (err.code === 'RATE_LIMIT_EXCEEDED') return json({ error: 'busy' }, 429);
    return json({ error: 'plaid', code: err.code, message: err.display }, 502);
  }
  return json({ error: 'server' }, 500);
}

export async function onRequestPost({ request, env, data: ctx }) {
  if (!plaidConfigured(env) || !env.USAGE_DB) return json({ error: 'not_configured' }, 503);
  const allowed = await mayUse(env.USAGE_DB, env, ctx.account, 'plaid');

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  const { action } = body || {};
  // Checked before anything reaches Plaid, so a blocked account can't create billable items.
  if (!allowed && action !== 'remove') return json({ error: 'plaid_not_allowed' }, 403);
  const sessionId = ctx.account.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length < 6 || sessionId.length > 128) {
    return json({ error: 'bad_session' }, 400);
  }

  const db = env.USAGE_DB;
  const envName = plaidEnv(env);
  const scope = await plaidScope(sessionId);
  try {
    await ensureSchema(db);
  } catch {
    return json({ error: 'db' }, 503);
  }

  try {
    // How many of the plan's bank links are left (the Trial counts every one ever made).
    if (action === 'config') {
      return json(await limitStatus(env, db, 'plaid', await countEnvItems(db, envName)));
    }

    if (action === 'link_token') {
      const request_ = {
        client_name: 'FinanceOS',
        user: { client_user_id: scope },
        country_codes: ['US'],
        language: 'en',
      };
      if (body.itemId != null) {
        // Update mode: reconnect an existing bank, no new products.
        if (!isId(body.itemId)) return json({ error: 'bad_item' }, 400);
        const item = await getItem(db, scope, body.itemId, envName);
        if (!item) return json({ error: 'unknown_item' }, 404);
        request_.access_token = await decryptToken(env, scope, item.token);
      } else {
        if ((await countItems(db, scope)) >= MAX_ITEMS_PER_SCOPE) return json({ error: 'item_limit' }, 403);
        if ((await limitStatus(env, db, 'plaid', await countEnvItems(db, envName))).remaining === 0) return json({ error: 'item_limit' }, 403);
        request_.products = ['transactions'];
        request_.optional_products = ['liabilities'];
        request_.transactions = { days_requested: 365 };
      }
      // An unregistered redirect URI (INVALID_FIELD) or liabilities not enabled on this Plaid
      // plan (INVALID_PRODUCT) shouldn't stop someone connecting: drop that part and retry.
      let attempt = { ...request_, redirect_uri: redirectUri(env, request) };
      let res;
      for (let i = 0; i < 3 && !res; i++) {
        try {
          res = await plaidCall(env, '/link/token/create', attempt);
        } catch (err) {
          const code = err instanceof PlaidError ? err.code : null;
          if (code === 'INVALID_FIELD' && attempt.redirect_uri) attempt = { ...attempt, redirect_uri: undefined };
          else if (code === 'INVALID_PRODUCT' && attempt.optional_products) attempt = { ...attempt, optional_products: undefined };
          else throw err;
        }
      }
      return json({ linkToken: res.link_token, expiration: res.expiration });
    }

    if (action === 'exchange') {
      if (typeof body.publicToken !== 'string' || body.publicToken.length > 300) return json({ error: 'bad_token' }, 400);
      if ((await countItems(db, scope)) >= MAX_ITEMS_PER_SCOPE) return json({ error: 'item_limit' }, 403);
      const institution = typeof body.institution === 'string' ? body.institution.slice(0, 80) : null;
      const res = await plaidCall(env, '/item/public_token/exchange', { public_token: body.publicToken });
      await countNew(db, 'plaid', await countEnvItems(db, envName));
      await saveItem(db, {
        itemId: res.item_id,
        scope,
        env: envName,
        token: await encryptToken(env, scope, res.access_token),
        institution,
      });
      return json({ itemId: res.item_id, institution });
    }

    if (action === 'sync') {
      if (!isId(body.itemId)) return json({ error: 'bad_item' }, 400);
      const cursor = typeof body.cursor === 'string' && body.cursor.length < 2000 ? body.cursor : '';
      const item = await getItem(db, scope, body.itemId, envName);
      if (!item) return json({ error: 'unknown_item' }, 404);
      const accessToken = await decryptToken(env, scope, item.token);

      const result = await syncTransactions(env, accessToken, cursor);
      if (body.liabilities) {
        try {
          const res = await plaidCall(env, '/liabilities/get', { access_token: accessToken });
          result.liabilities = pickLiabilities(res.liabilities);
        } catch (err) {
          // Not every bank or account supports liabilities; transactions still synced fine.
          if (err instanceof PlaidError && RELINK_CODES.has(err.code)) throw err;
          result.liabilities = null;
        }
      }
      // Live balances straight from the bank (Plaid's sync only has them as of its last
      // daily update), so the numbers on screen are today's.
      if (body.balances) {
        try {
          const res = await plaidCall(env, '/accounts/balance/get', { access_token: accessToken });
          const live = new Map((res.accounts || []).map((a) => [a.account_id, pickAccount(a)]));
          if (!result.accounts?.length) result.accounts = [...live.values()];
          else result.accounts = result.accounts.map((a) => (live.has(a.id) ? { ...a, ...pickBalances(live.get(a.id)) } : a));
          result.balancesAt = Date.now();
        } catch (err) {
          if (err instanceof PlaidError && RELINK_CODES.has(err.code)) throw err;
        }
      }
      // Ask Plaid to check the bank for new transactions now instead of waiting for its next
      // daily update. They arrive on a later sync. Not every plan or bank allows it: ignore that.
      if (body.refresh) {
        try {
          await plaidCall(env, '/transactions/refresh', { access_token: accessToken });
          result.refreshedAt = Date.now();
        } catch (err) {
          if (err instanceof PlaidError && RELINK_CODES.has(err.code)) throw err;
          result.refreshError = err instanceof PlaidError ? err.code : 'error';
        }
      }
      // Plaid keeps answering sync with old data when it can't reach the bank: say so.
      try {
        result.health = pickHealth(await plaidCall(env, '/item/get', { access_token: accessToken }));
      } catch (err) {
        if (err instanceof PlaidError && RELINK_CODES.has(err.code)) throw err;
        result.health = null;
      }
      return json(result);
    }

    if (action === 'remove') {
      if (!isId(body.itemId)) return json({ error: 'bad_item' }, 400);
      const item = await getItem(db, scope, body.itemId, envName);
      if (item) {
        try {
          await plaidCall(env, '/item/remove', { access_token: await decryptToken(env, scope, item.token) });
        } catch (err) {
          // Already gone at Plaid: still forget it here.
          if (!(err instanceof PlaidError) || !/ITEM_NOT_FOUND|INVALID_ACCESS_TOKEN/.test(err.code)) throw err;
        }
      }
      await deleteItem(db, scope, body.itemId);
      return json({ ok: true });
    }

    return json({ error: 'bad_action' }, 400);
  } catch (err) {
    return plaidFailure(err);
  }
}

const pickBalances = (a) => ({ balance: a.balance, available: a.available, limit: a.limit });

async function countEnvItems(db, envName) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM plaid_items WHERE env = ?1').bind(envName).first();
  return row?.n ?? 0;
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}

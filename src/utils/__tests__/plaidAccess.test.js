import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { plaidAllowed, plaidAllowedEmails } from '../../../server/plaid.js';
import { publicAccount } from '../../../server/auth.js';
import { onRequestPost as plaidRoute } from '../../../functions/api/plaid.js';
import { onRequest as authRoute } from '../../../functions/api/auth/[action].js';

let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }
const withDb = DatabaseSync ? describe : describe.skip;

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { sql.prepare(query).run(...args); return { success: true }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

const owner = { email: 'owner@example.com', role: 'admin', sessionId: 'abc-123456' };
const friend = { email: 'friend@example.com', role: 'user', sessionId: 'def-654321-x' };

describe('who may connect banks through Plaid', () => {
  it('allows the admin role and the ADMIN_EMAIL account', () => {
    expect(plaidAllowed({}, owner)).toBe(true);
    expect(plaidAllowed({ ADMIN_EMAIL: ' Owner@Example.com ' }, { ...owner, role: 'user' })).toBe(true);
  });

  it('refuses everyone else unless listed in PLAID_ALLOWED_EMAILS', () => {
    expect(plaidAllowed({}, friend)).toBe(false);
    expect(plaidAllowed({ ADMIN_EMAIL: 'owner@example.com' }, friend)).toBe(false);
    expect(plaidAllowed({ PLAID_ALLOWED_EMAILS: 'a@b.com, Friend@Example.com' }, friend)).toBe(true);
    expect(plaidAllowed({}, null)).toBe(false);
    expect(plaidAllowed({}, { role: 'user' })).toBe(false);
    expect(plaidAllowedEmails({ PLAID_ALLOWED_EMAILS: 'a@b.com;  c@d.com\ne@f.com' })).toEqual(['a@b.com', 'c@d.com', 'e@f.com']);
  });

  it('tells the browser through the account', () => {
    expect(publicAccount(owner).plaid).toBe(true);
    expect(publicAccount(friend).plaid).toBe(false);
    expect(publicAccount(friend, { PLAID_ALLOWED_EMAILS: 'friend@example.com' }).plaid).toBe(true);
  });
});

withDb('/api/plaid enforces it on the server', () => {
  let env;
  let fetchSpy;
  beforeEach(() => {
    env = { USAGE_DB: fakeD1(), PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret', PLAID_ENV: 'sandbox' };
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/link/token/create')) {
        return new Response(JSON.stringify({ link_token: 'link-sandbox-1', expiration: 'soon' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error_code: 'UNEXPECTED' }), { status: 400 });
    });
  });
  afterEach(() => fetchSpy.mockRestore());

  const call = (account, body) => plaidRoute({
    request: new Request('https://app.test/api/plaid', { method: 'POST', body: JSON.stringify(body) }),
    env,
    data: { account },
  });

  it('refuses link tokens, exchanges and syncs for other accounts without calling Plaid', async () => {
    for (const body of [
      { action: 'link_token' },
      { action: 'link_token', itemId: 'item-1' },
      { action: 'exchange', publicToken: 'public-sandbox-1' },
      { action: 'sync', itemId: 'item-1', cursor: '' },
    ]) {
      const res = await call(friend, body);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'plaid_not_allowed' });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still lets other accounts remove a connection they already have', async () => {
    const res = await call(friend, { action: 'remove', itemId: 'item-1' });
    expect(res.status).toBe(200);
  });

  it('works as before for the owner', async () => {
    const res = await call(owner, { action: 'link_token' });
    expect(res.status).toBe(200);
    expect((await res.json()).linkToken).toBe('link-sandbox-1');
  });

  it('works for an email added to PLAID_ALLOWED_EMAILS', async () => {
    env.PLAID_ALLOWED_EMAILS = 'friend@example.com';
    expect((await call(friend, { action: 'link_token' })).status).toBe(200);
  });
});

withDb('/api/auth reports plaid access', () => {
  it('is true for the admin and false for an invited user', async () => {
    const env = { USAGE_DB: fakeD1(), ADMIN_EMAIL: 'owner@example.com' };
    const post = (action, body, cookie) => authRoute({
      request: new Request(`https://app.test/api/auth/${action}`, {
        method: 'POST', headers: cookie ? { Cookie: cookie } : {}, body: JSON.stringify(body),
      }),
      env,
      params: { action },
    });
    const admin = await post('signup', { email: 'owner@example.com', username: 'owner', password: 'longenough1' });
    expect((await admin.json()).account.plaid).toBe(true);

    await env.USAGE_DB.prepare('INSERT INTO invites (email, created_at) VALUES (?1, ?2)').bind('friend@example.com', 1).run();
    const user = await post('signup', { email: 'friend@example.com', username: 'friend', password: 'longenough1' });
    expect((await user.json()).account.plaid).toBe(false);

    const login = await post('login', { login: 'friend', password: 'longenough1' });
    expect((await login.json()).account.plaid).toBe(false);
  });
});

withDb('/api/plaid sync keeps numbers current', () => {
  it('adds live balances, asks Plaid to refresh on request, and passes pending charges with their link', async () => {
    const env = { USAGE_DB: fakeD1(), PLAID_CLIENT_ID: 'id', PLAID_SECRET: 'secret', PLAID_ENV: 'sandbox' };
    const paths = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      paths.push(path);
      const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
      if (path === '/item/public_token/exchange') return ok({ item_id: 'item-1', access_token: 'access-1' });
      if (path === '/transactions/sync') {
        return ok({
          added: [{ transaction_id: 'posted1', pending_transaction_id: 'p1', account_id: 'a1', amount: 9, date: '2026-12-18', name: 'Cafe', pending: false }],
          modified: [], removed: [{ transaction_id: 'p1' }],
          accounts: [{ account_id: 'a1', name: 'Checking', type: 'depository', balances: { current: 100 } }],
          next_cursor: 'c1', has_more: false,
        });
      }
      if (path === '/accounts/balance/get') return ok({ accounts: [{ account_id: 'a1', name: 'Checking', type: 'depository', balances: { current: 87.5, available: 80 } }] });
      if (path === '/transactions/refresh') return new Response(JSON.stringify({ error_code: 'INVALID_PRODUCT' }), { status: 400 });
      if (path === '/item/get') return ok({ item: {}, status: { transactions: { last_successful_update: new Date().toISOString() } } });
      return new Response('{}', { status: 400 });
    });
    const call = (body) => plaidRoute({ request: new Request('https://app.test/api/plaid', { method: 'POST', body: JSON.stringify(body) }), env, data: { account: owner } })
      .then((r) => r.json());
    await call({ action: 'exchange', publicToken: 'public-1', institution: 'Bank' });
    const r = await call({ action: 'sync', itemId: 'item-1', cursor: '', balances: true, refresh: true });
    expect(r.accounts[0]).toMatchObject({ id: 'a1', balance: 87.5, available: 80 });
    expect(r.balancesAt).toBeGreaterThan(0);
    expect(r.refreshError).toBe('INVALID_PRODUCT'); // a plan without refresh still syncs fine
    expect(r.added[0]).toMatchObject({ id: 'posted1', pendingId: 'p1' });
    expect(r.removed).toEqual(['p1']);
    const plain = await call({ action: 'sync', itemId: 'item-1', cursor: 'c1' });
    expect(plain.balancesAt).toBeUndefined();
    expect(paths.filter((p) => p === '/accounts/balance/get')).toHaveLength(1);
    fetchSpy.mockRestore();
  });
});

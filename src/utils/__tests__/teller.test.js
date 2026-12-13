import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { pickAccount, pickTransaction, outflowSign, syncEnrollment, tellerConfigured } from '../../../server/teller.js';
import { limitStatus, countNew, capFor } from '../../../server/bankLimits.js';
import { onRequestPost as tellerRoute } from '../../../functions/api/teller.js';
import { publicAccount } from '../../../server/auth.js';
import { applyBankSync } from '../bankSync.js';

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
  return { prepare: (q) => stmt(q) };
}

const ACCOUNTS = [
  { id: 'acc_chk', name: 'Adv Plus Banking', type: 'depository', subtype: 'checking', last_four: '4821', status: 'open', institution: { name: 'Bank of America', id: 'bofa' } },
  { id: 'acc_cc', name: 'Cash Rewards Visa', type: 'credit', subtype: 'credit_card', last_four: '1111', status: 'open', institution: { name: 'Bank of America', id: 'bofa' } },
];
const TXNS = {
  acc_chk: [
    { id: 'tx1', account_id: 'acc_chk', amount: '-42.10', date: '2026-12-11', description: 'TRADER JOES #123', status: 'posted', type: 'card_payment', details: { category: 'groceries', counterparty: { name: "Trader Joe's", type: 'organization' } } },
    { id: 'tx2', account_id: 'acc_chk', amount: '1500.00', date: '2026-12-10', description: 'ACME PAYROLL DIR DEP', status: 'posted', type: 'ach', details: { category: 'income', counterparty: { name: 'ACME', type: 'organization' } } },
    { id: 'tx3', account_id: 'acc_chk', amount: '-9.99', date: '2026-12-12', description: 'PENDING', status: 'pending', type: 'card_payment', details: {} },
  ],
  // This bank sends card purchases positive.
  acc_cc: [
    { id: 'tx4', account_id: 'acc_cc', amount: '25.00', date: '2026-12-09', description: 'NETFLIX.COM', status: 'posted', type: 'card_payment', details: { category: 'software', counterparty: { name: 'Netflix' } } },
    { id: 'tx5', account_id: 'acc_cc', amount: '60.00', date: '2026-12-08', description: 'SHELL OIL', status: 'posted', type: 'card_payment', details: { category: 'fuel' } },
    { id: 'tx6', account_id: 'acc_cc', amount: '-200.00', date: '2026-12-07', description: 'PAYMENT THANK YOU', status: 'posted', type: 'payment', details: {} },
  ],
};
const BALANCES = { acc_chk: { ledger: '812.50', available: '800.00' }, acc_cc: { ledger: '845.10', available: '1154.90' } };

function fakeProxy({ fail } = {}) {
  const calls = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization });
      if (fail) return new Response(JSON.stringify({ error: { code: fail, message: 'x' } }), { status: 404 });
      const u = new URL(url);
      const m = u.pathname.match(/^\/accounts\/([^/]+)\/(transactions|balances)$/);
      if (u.pathname === '/accounts') return Response.json(ACCOUNTS);
      if (m?.[2] === 'balances') return Response.json(BALANCES[m[1]]);
      if (m?.[2] === 'transactions') return Response.json(TXNS[m[1]]);
      return new Response('{}', { status: 404 });
    },
  };
}

describe('Teller data → the app’s bank sync shape', () => {
  it('maps accounts like Plaid (owed card balance positive)', () => {
    expect(pickAccount(ACCOUNTS[1], BALANCES.acc_cc)).toMatchObject({ id: 'tl_acc_cc', type: 'credit', balance: 845.1, mask: '1111', institution: 'Bank of America' });
    expect(pickAccount(ACCOUNTS[0], BALANCES.acc_chk)).toMatchObject({ type: 'depository', balance: 812.5 });
  });

  it('works out each card’s sign from its purchases', () => {
    expect(outflowSign(TXNS.acc_cc, 'credit')).toBe(1);
    expect(outflowSign(TXNS.acc_cc.map((t) => ({ ...t, amount: String(-Number(t.amount)) })), 'credit')).toBe(-1);
    expect(outflowSign(TXNS.acc_chk, 'depository')).toBe(-1);
  });

  it('turns amounts into Plaid’s sign and maps categories', () => {
    const chk = pickAccount(ACCOUNTS[0]);
    expect(pickTransaction(TXNS.acc_chk[0], chk, -1)).toMatchObject({ id: 'tl_tx1', amount: 42.1, name: "Trader Joe's", category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' });
    expect(pickTransaction(TXNS.acc_chk[1], chk, -1)).toMatchObject({ amount: -1500, category: 'INCOME', detailed: 'INCOME_WAGES' });
    const cc = pickAccount(ACCOUNTS[1]);
    expect(pickTransaction(TXNS.acc_cc[0], cc, 1)).toMatchObject({ amount: 25 });
    expect(pickTransaction(TXNS.acc_cc[2], cc, 1)).toMatchObject({ amount: -200, category: 'LOAN_PAYMENTS' });
  });

  it('syncs an enrollment through the proxy with the token as Basic auth, skipping pending', async () => {
    const proxy = fakeProxy();
    const r = await syncEnrollment({ TELLER_PROXY: proxy }, 'token_abc');
    expect(proxy.calls[0].auth).toBe(`Basic ${btoa('token_abc:')}`);
    expect(r.accounts).toHaveLength(2);
    expect(r.added.map((t) => t.id).sort()).toEqual(['tl_tx1', 'tl_tx2', 'tl_tx4', 'tl_tx5', 'tl_tx6']);
    // The card payment from checking isn't double-counted as spending once applied.
    const state = { transactions: [], debts: [], settings: {}, bankInbox: [], bankLinks: [{ itemId: 'tl_1', provider: 'teller', linkId: '1', accounts: [], cursor: '', status: 'ok' }] };
    let n = 0;
    const next = applyBankSync(state, { itemId: 'tl_1', result: r, at: 1 }, () => `n${++n}`);
    expect(next.transactions.find((t) => t.name === 'Netflix')).toMatchObject({ type: 'expense', amount: 25 });
    expect(next.transactions.some((t) => t.name === 'PAYMENT THANK YOU')).toBe(false);
  });

  it('is only on when the app id and proxy are set, and the browser is told', () => {
    expect(tellerConfigured({})).toBe(false);
    const env = { TELLER_APP_ID: 'app_1', TELLER_PROXY: fakeProxy() };
    expect(tellerConfigured(env)).toBe(true);
    expect(publicAccount({ email: 'a@b.c', role: 'user' }, env).teller).toBe(true);
  });
});

withDb('free-tier connection counts', () => {
  it('only go up, start from stored rows, and close at the cap', async () => {
    const db = fakeD1();
    expect(capFor({ PLAID_ENV: 'production' }, 'plaid')).toBe(10);
    expect(capFor({ PLAID_ENV: 'sandbox' }, 'plaid')).toBe(0);
    expect(capFor({}, 'teller')).toBe(100);
    expect(capFor({ TELLER_ENROLLMENT_CAP: '3' }, 'teller')).toBe(3);
    expect(await limitStatus({ PLAID_ENV: 'production' }, db, 'plaid', 2)).toEqual({ cap: 10, used: 2, remaining: 8 });
    await countNew(db, 'plaid', 2);
    // A bank was disconnected (1 row left): the slot is still used.
    expect(await limitStatus({ PLAID_ENV: 'production' }, db, 'plaid', 1)).toEqual({ cap: 10, used: 3, remaining: 7 });
    expect(await limitStatus({ PLAID_ENV: 'production', PLAID_ITEM_CAP: '3' }, db, 'plaid', 1)).toMatchObject({ remaining: 0 });
  });
});

withDb('/api/teller', () => {
  let env;
  const account = { sessionId: 'sess-123456', email: 'a@b.com', role: 'user' };
  const call = (body, acct = account) => tellerRoute({
    request: new Request('https://x/api/teller', { method: 'POST', body: JSON.stringify(body) }), env, data: { account: acct },
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  beforeEach(() => { env = { USAGE_DB: fakeD1(), SUPABASE_KEY: 'k', TELLER_APP_ID: 'app_1', TELLER_PROXY: fakeProxy(), TELLER_ENROLLMENT_CAP: '2' }; });

  it('is open to any account: config, save, sync, remove; counts toward the cap', async () => {
    expect((await call({ action: 'config' })).body).toEqual({ applicationId: 'app_1', environment: 'development', cap: 2, used: 0, remaining: 2 });
    const saved = await call({ action: 'save', accessToken: 'token_abc', enrollmentId: 'enr_1', institution: 'Bank of America' });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('token_abc');
    expect((await call({ action: 'config' })).body.remaining).toBe(1);
    // Saving the same enrollment again (a repair) doesn't count twice.
    await call({ action: 'save', accessToken: 'token_abc', enrollmentId: 'enr_1', institution: 'Bank of America' });
    expect((await call({ action: 'config' })).body.remaining).toBe(1);
    const s = await call({ action: 'sync', linkId: saved.body.linkId });
    expect(s.body.added).toHaveLength(5);
    expect((await call({ action: 'sync', linkId: saved.body.linkId }, { ...account, sessionId: 'someone-else' })).status).toBe(404);
    expect((await call({ action: 'remove', linkId: saved.body.linkId })).body.ok).toBe(true);
    // Removing doesn't give the slot back.
    expect((await call({ action: 'config' })).body.remaining).toBe(1);
  });

  it('asks to log in again when the bank disconnected', async () => {
    const saved = await call({ action: 'save', accessToken: 'token_abc', enrollmentId: 'enr_1' });
    env.TELLER_PROXY = fakeProxy({ fail: 'enrollment.disconnected.credentials_invalid' });
    const s = await call({ action: 'sync', linkId: saved.body.linkId });
    expect(s.status).toBe(409);
    expect(s.body.error).toBe('relink');
  });

  it('is off without the proxy', async () => {
    delete env.TELLER_PROXY;
    expect((await call({ action: 'config' })).status).toBe(503);
  });
});

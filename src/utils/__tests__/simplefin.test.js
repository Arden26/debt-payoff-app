import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import {
  claimUrlFromToken, safeSimplefinUrl, shapeAccountSet, guessAccountType, fetchWindow, pickErrors, claimToken,
} from '../../../server/simplefin.js';
import { pickHealth } from '../../../server/plaid.js';
import { applyBankSync, linkStatusFromResult, linkNeedsSync } from '../bankSync.js';
import { onRequestPost as simplefinRoute } from '../../../functions/api/simplefin.js';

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

const DAY = 86400;
const ACCESS = 'https://user:pass@beta-bridge.simplefin.org/simplefin';
const SET = {
  errlist: [],
  connections: [{ conn_id: 'c1', name: 'Bank of America', org_id: 'boa', sfin_url: 'x' }],
  accounts: [
    {
      id: 'chk1', name: 'Adv Plus Banking 1234', conn_id: 'c1', currency: 'USD', balance: '512.40', 'available-balance': '500.00', 'balance-date': 1797000000,
      transactions: [
        { id: 't1', posted: 1797000000, amount: '-12.50', description: 'SQ *BLUE BOTTLE', payee: 'Blue Bottle' },
        { id: 't2', posted: 1797000000 + DAY, amount: '1500.00', description: 'ACME PAYROLL DIR DEP' },
        { id: 't3', posted: 0, amount: '-5.00', description: 'PENDING THING', pending: true },
        { id: 't4', posted: 1797000000, amount: '-200.00', description: 'BA ELECTRONIC PAYMENT CREDIT CARD' },
      ],
    },
    { id: 'cc1', name: 'Customized Cash Rewards Visa', conn_id: 'c1', currency: 'USD', balance: '-845.10', transactions: [] },
  ],
};

describe('SimpleFIN setup tokens', () => {
  it('decodes a setup token to a simplefin.org claim URL only', () => {
    const token = btoa('https://beta-bridge.simplefin.org/simplefin/claim/abc');
    expect(claimUrlFromToken(token).hostname).toBe('beta-bridge.simplefin.org');
    expect(claimUrlFromToken(`  ${token}\n`).pathname).toBe('/simplefin/claim/abc');
    expect(claimUrlFromToken(btoa('https://evil.example.com/simplefin/claim/abc'))).toBeNull();
    expect(claimUrlFromToken(btoa('http://bridge.simplefin.org/claim'))).toBeNull();
    expect(claimUrlFromToken('not base64 !!')).toBeNull();
    expect(safeSimplefinUrl('https://simplefin.org.evil.com/x')).toBeNull();
  });

  it('claims once and refuses an access URL on another host', async () => {
    const token = btoa('https://beta-bridge.simplefin.org/simplefin/claim/abc');
    const ok = vi.fn(async () => new Response(ACCESS));
    await expect(claimToken(token, ok)).resolves.toBe(ACCESS);
    expect(ok.mock.calls[0][1].method).toBe('POST');
    await expect(claimToken(token, async () => new Response('', { status: 403 }))).rejects.toMatchObject({ code: 'token_used' });
    await expect(claimToken(token, async () => new Response('https://u:p@evil.com/x'))).rejects.toMatchObject({ code: 'bridge_error' });
  });
});

describe('SimpleFIN data → the app’s bank sync shape', () => {
  it('maps accounts with types and owed balances positive, and skips pending lines', () => {
    const r = shapeAccountSet(SET);
    expect(r.institutions).toEqual(['Bank of America']);
    expect(r.accounts.map((a) => [a.id, a.type, a.balance, a.mask])).toEqual([
      ['sf_chk1', 'depository', 512.4, '1234'],
      ['sf_cc1', 'credit', 845.1, null],
    ]);
    expect(r.added.map((t) => t.id)).toEqual(['sf_chk1_t1', 'sf_chk1_t2', 'sf_chk1_t4']);
    const [coffee, pay, card] = r.added;
    expect(coffee).toMatchObject({ amount: 12.5, name: 'Blue Bottle', date: '2026-12-11', pending: false });
    expect(pay).toMatchObject({ amount: -1500, detailed: 'INCOME_WAGES' });
    expect(card).toMatchObject({ detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' });
  });

  it('guesses account types from names', () => {
    expect(guessAccountType({ name: 'Sapphire Preferred' })).toBe('credit');
    expect(guessAccountType({ name: 'Auto Loan' })).toBe('loan');
    expect(guessAccountType({ name: 'Everyday Checking' })).toBe('depository');
  });

  it('asks for at most 90 days, overlapping the last good fetch by 5 days', () => {
    const now = Date.UTC(2026, 11, 12);
    const first = fetchWindow(null, now);
    expect(Math.round((now - first.startDate) / 864e5)).toBe(89);
    const next = fetchWindow(now - 864e5, now);
    expect(Math.round((now - next.startDate) / 864e5)).toBe(6);
  });

  it('flags bank logins that need fixing at the Bridge', () => {
    expect(pickErrors({ errlist: [{ code: 'con.auth', msg: 'Log in to Chase again' }] })).toEqual({ messages: ['Log in to Chase again'], needsLogin: true });
    expect(pickErrors({ errors: ['Connection to Revolut may need attention'] }).needsLogin).toBe(false);
  });

  it('applies through applyBankSync like Plaid, and doesn’t double-count lines Plaid already brought', () => {
    let n = 0;
    const state = {
      transactions: [{ id: 'p1', type: 'expense', amount: 12.5, date: '2026-12-11', source: 'bank', bankTxnId: 'plaid-abc', name: 'Blue Bottle' }],
      debts: [], settings: {}, bankInbox: [],
      bankLinks: [{ itemId: 'sf_1', provider: 'simplefin', linkId: '1', institution: 'SimpleFIN · Bank of America', accounts: [], cursor: '', status: 'ok' }],
    };
    const result = shapeAccountSet(SET);
    const next = applyBankSync(state, { itemId: 'sf_1', result, at: 5 }, () => `n${++n}`);
    const names = next.transactions.map((t) => t.name);
    expect(names.filter((x) => x === 'Blue Bottle')).toHaveLength(1); // matched Plaid's copy
    expect(names).toContain('ACME PAYROLL DIR DEP');
    expect(next.bankLinks[0]).toMatchObject({ lastSync: 5, status: 'ok', accounts: result.accounts });
    // The same window again (the Bridge overlaps): nothing new.
    expect(applyBankSync(next, { itemId: 'sf_1', result, at: 6 }, () => 'x').transactions).toHaveLength(next.transactions.length);
  });

  it('syncs SimpleFIN links on a slower schedule', () => {
    const now = 10 * 3600e3;
    expect(linkNeedsSync({ provider: 'simplefin', lastSync: now - 3600e3 }, now)).toBe(false);
    expect(linkNeedsSync({ lastSync: now - 3600e3 }, now)).toBe(true);
  });
});

describe('Plaid link health', () => {
  const now = Date.parse('2026-12-12T20:00:00Z');
  it('reads /item/get into needs-login and stale flags', () => {
    expect(pickHealth({ item: { error: { error_code: 'ITEM_LOGIN_REQUIRED', display_message: 'Log in again' } }, status: {} }, now))
      .toMatchObject({ needsLogin: true, errorCode: 'ITEM_LOGIN_REQUIRED' });
    const stale = pickHealth({ item: { error: null }, status: { transactions: { last_successful_update: '2026-12-07T10:00:00Z', last_failed_update: '2026-12-12T10:00:00Z' } } }, now);
    expect(stale).toMatchObject({ needsLogin: false, stale: true });
    expect(stale.failingSince).toBe(Date.parse('2026-12-12T10:00:00Z'));
    expect(pickHealth({ item: {}, status: { transactions: { last_successful_update: '2026-12-12T08:00:00Z' } } }, now))
      .toMatchObject({ stale: false, failingSince: null });
  });

  it('turns health into what Settings → Banks shows', () => {
    const link = { institution: 'Bank of America' };
    expect(linkStatusFromResult({ health: { needsLogin: true } }, link).status).toBe('relink');
    const s = linkStatusFromResult({ health: { stale: true, lastUpdate: Date.parse('2026-12-07T12:00:00Z') } }, link);
    expect(s.status).toBe('stale');
    expect(s.error).toMatch(/Bank of America hasn’t sent new transactions since Dec 7/);
    expect(linkStatusFromResult({ health: { stale: false } }, link)).toEqual({ status: 'ok', error: null });
    expect(linkStatusFromResult({ needsLogin: true, messages: ['Log in to Chase'] }, link)).toEqual({ status: 'relink', error: 'Log in to Chase' });
  });
});

withDb('/api/simplefin', () => {
  let env;
  let fetchSpy;
  const account = { sessionId: 'sess-123456', email: 'a@b.com', role: 'user' };
  const call = (body) => simplefinRoute({
    request: new Request('https://x/api/simplefin', { method: 'POST', body: JSON.stringify(body) }),
    env, data: { account },
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

  beforeEach(() => {
    env = { USAGE_DB: fakeD1(), SUPABASE_KEY: 'k' };
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/claim/')) return new Response(ACCESS);
      if (String(url).includes('/accounts')) {
        expect(init.headers.Authorization).toBe(`Basic ${btoa('user:pass')}`);
        expect(String(url)).not.toContain('pass@');
        return new Response(JSON.stringify(SET));
      }
      return new Response('', { status: 404 });
    });
  });
  afterEach(() => fetchSpy.mockRestore());

  it('connects for any account, keeps the access URL secret and limits calls', async () => {
    const c = await call({ action: 'connect', setupToken: btoa('https://beta-bridge.simplefin.org/simplefin/claim/abc') });
    expect(c.status).toBe(200);
    expect(c.body.institutions).toEqual(['Bank of America']);
    expect(JSON.stringify(c.body)).not.toContain('pass');
    const s = await call({ action: 'sync', linkId: c.body.linkId });
    expect(s.status).toBe(200);
    expect(s.body.added).toHaveLength(3);
    const again = await call({ action: 'sync', linkId: c.body.linkId, force: true });
    expect(again.body.skipped).toBe(true);
    const other = await simplefinRoute({
      request: new Request('https://x/api/simplefin', { method: 'POST', body: JSON.stringify({ action: 'sync', linkId: c.body.linkId }) }),
      env, data: { account: { ...account, sessionId: 'someone-else-1' } },
    });
    expect(other.status).toBe(404);
    expect((await call({ action: 'remove', linkId: c.body.linkId })).body.ok).toBe(true);
    expect((await call({ action: 'sync', linkId: c.body.linkId })).status).toBe(404);
  });

  it('reports an ended Bridge subscription', async () => {
    const c = await call({ action: 'connect', setupToken: btoa('https://beta-bridge.simplefin.org/simplefin/claim/abc') });
    fetchSpy.mockImplementation(async () => new Response('', { status: 402 }));
    const s = await call({ action: 'sync', linkId: c.body.linkId });
    expect(s).toEqual({ status: 402, body: { error: 'payment_required' } });
  });
});

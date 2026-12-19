import { describe, it, expect } from 'vitest';
import { toAppTransaction, applyBankSync, untrackedDebtAccounts, debtFromAccount, linkNeedsSync } from '../bankSync.js';
import { detectKlarnaPlans, klarnaBalance, debtFromKlarna } from '../klarna.js';
import {
  encryptToken, decryptToken, plaidScope, pickLiabilities, syncTransactions, plaidEnv,
} from '../../../server/plaid.js';

const plaidTxn = (over = {}) => ({
  id: 'tx1', accountId: 'acc-chk', accountType: 'depository', amount: 12.5, date: '2026-11-20',
  name: 'Blue Bottle', pending: false, category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE', ...over,
});

let n = 0;
const newId = () => `id${++n}`;

const baseState = (over = {}) => ({
  transactions: [],
  debts: [],
  bankLinks: [{ itemId: 'item1', institution: 'Chase', accounts: [], cursor: '', lastSync: null, status: 'ok' }],
  ...over,
});

describe('toAppTransaction', () => {
  it('maps spending and income with Plaid sign convention', () => {
    expect(toAppTransaction(plaidTxn())).toMatchObject({ type: 'expense', amount: 12.5, category: 'Food', source: 'bank', bankTxnId: 'tx1' });
    const pay = toAppTransaction(plaidTxn({ amount: -2500, category: 'INCOME', detailed: 'INCOME_WAGES', name: 'ACME Payroll' }));
    expect(pay).toMatchObject({ type: 'income', amount: 2500, category: 'Salary' });
  });

  it('counts pending charges (marked pending) and skips transfers between your own accounts', () => {
    expect(toAppTransaction(plaidTxn({ pending: true }))).toMatchObject({ pending: true, amount: 12.5, type: 'expense' });
    expect(toAppTransaction(plaidTxn())).not.toHaveProperty('pending');
    expect(toAppTransaction(plaidTxn({ category: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' }))).toBeNull();
  });

  it('does not double-count credit card payments', () => {
    // Payment arriving on the card
    expect(toAppTransaction(plaidTxn({ accountType: 'credit', amount: -300, category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' }))).toBeNull();
    // Payment leaving checking: a transfer when the card is connected, a debt payment otherwise
    const out = plaidTxn({ amount: 300, category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' });
    expect(toAppTransaction(out, { hasCreditAccount: true })).toBeNull();
    expect(toAppTransaction(out, { hasCreditAccount: false })).toMatchObject({ category: 'Debt Payment' });
  });

  it('ignores loan-account activity (interest accruing, payments arriving)', () => {
    expect(toAppTransaction(plaidTxn({ accountType: 'loan', amount: 41.2, category: 'BANK_FEES', detailed: 'BANK_FEES_INTEREST_CHARGE' }))).toBeNull();
    expect(toAppTransaction(plaidTxn({ accountType: 'loan', amount: -900, category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' }))).toBeNull();
    // The payment leaving checking still counts
    expect(toAppTransaction(plaidTxn({ amount: 900, category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_MORTGAGE_PAYMENT' }))).toMatchObject({ category: 'Housing' });
  });

  it('uses rent and subscription detail categories', () => {
    expect(toAppTransaction(plaidTxn({ category: 'RENT_AND_UTILITIES', detailed: 'RENT_AND_UTILITIES_RENT' })).category).toBe('Housing');
    expect(toAppTransaction(plaidTxn({ category: 'ENTERTAINMENT', detailed: 'ENTERTAINMENT_TV_AND_MOVIES' })).category).toBe('Subscriptions');
  });

  it('treats money back from a shop as a refund', () => {
    expect(toAppTransaction(plaidTxn({ amount: -20, category: 'GENERAL_MERCHANDISE' }))).toMatchObject({ type: 'income', category: 'Refund' });
  });
});

describe('applyBankSync', () => {
  const result = {
    added: [plaidTxn(), plaidTxn({ id: 'tx2', amount: 60, name: 'Shell', category: 'TRANSPORTATION', detailed: 'TRANSPORTATION_GAS' })],
    modified: [], removed: [],
    accounts: [{ id: 'acc-chk', name: 'Checking', type: 'depository', balance: 1200 }],
    nextCursor: 'c1', hasMore: false,
  };

  it('adds transactions, stores the cursor and is idempotent', () => {
    const s1 = applyBankSync(baseState(), { itemId: 'item1', result, at: 5 }, newId);
    expect(s1.transactions).toHaveLength(2);
    expect(s1.bankLinks[0]).toMatchObject({ cursor: 'c1', lastSync: 5, status: 'ok' });
    expect(s1.bankLinks[0].accounts[0].balance).toBe(1200);
    const s2 = applyBankSync(s1, { itemId: 'item1', result, at: 6 }, newId);
    expect(s2.transactions).toHaveLength(2);
  });

  it('links a matching hand-entered transaction instead of duplicating it', () => {
    const manual = { id: 'm1', type: 'expense', name: 'Gas', amount: 60, date: '2026-11-19', category: 'Transport' };
    const s = applyBankSync(baseState({ transactions: [manual] }), { itemId: 'item1', result }, newId);
    expect(s.transactions).toHaveLength(2);
    expect(s.transactions.find((t) => t.id === 'm1')).toMatchObject({ bankTxnId: 'tx2', name: 'Gas' });
  });

  it('applies removals and modifications, keeping the person’s edits', () => {
    const s1 = applyBankSync(baseState(), { itemId: 'item1', result }, newId);
    const edited = { ...s1, transactions: s1.transactions.map((t) => (t.bankTxnId === 'tx1' ? { ...t, name: 'Coffee', category: 'Personal' } : t)) };
    const s2 = applyBankSync(edited, {
      itemId: 'item1',
      result: { added: [], modified: [plaidTxn({ amount: 13 })], removed: ['tx2'], nextCursor: 'c2' },
    }, newId);
    expect(s2.transactions).toHaveLength(1);
    expect(s2.transactions[0]).toMatchObject({ name: 'Coffee', category: 'Personal', amount: 13 });
  });

  it('re-adds a transaction removed and added again in the same sync', () => {
    const s1 = applyBankSync(baseState(), { itemId: 'item1', result }, newId);
    const s2 = applyBankSync(s1, {
      itemId: 'item1', result: { added: [plaidTxn({ amount: 14 })], modified: [], removed: ['tx1'], nextCursor: 'c3' },
    }, newId);
    expect(s2.transactions.filter((t) => t.bankTxnId === 'tx1')).toEqual([expect.objectContaining({ amount: 14 })]);
  });

  it('remembers how the person categorises a merchant', () => {
    const prior = { id: 'p', type: 'expense', name: 'Blue Bottle', amount: 5, date: '2026-10-01', category: 'Personal' };
    const s = applyBankSync(baseState({ transactions: [prior] }), { itemId: 'item1', result }, newId);
    expect(s.transactions.find((t) => t.bankTxnId === 'tx1').category).toBe('Personal');
  });

  it('updates linked debts from balances and liabilities', () => {
    const state = baseState({ debts: [{ id: 'd1', name: 'Visa', balance: 900, apr: 20, minPayment: 30, dueDay: 1, bankAccountId: 'acc-card' }] });
    const s = applyBankSync(state, {
      itemId: 'item1',
      result: {
        added: [], modified: [], removed: [], nextCursor: 'c',
        accounts: [{ id: 'acc-card', name: 'Visa', type: 'credit', balance: 845.2 }],
        liabilities: { 'acc-card': { apr: 24.99, minPayment: 35, dueDate: '2026-12-18' } },
      },
    }, newId);
    expect(s.debts[0]).toMatchObject({ balance: 845.2, apr: 24.99, minPayment: 35, dueDay: 18 });
  });

  it('ignores results for an unknown connection', () => {
    const state = baseState();
    expect(applyBankSync(state, { itemId: 'nope', result }, newId)).toBe(state);
  });
});

describe('debt suggestions', () => {
  it('lists untracked cards and loans, not ignored or tracked ones', () => {
    const state = baseState({
      debts: [{ id: 'd', bankAccountId: 'a2' }],
      bankLinks: [{
        itemId: 'i', institution: 'Chase', ignoredAccounts: ['a3'],
        accounts: [
          { id: 'a1', name: 'Freedom', type: 'credit', balance: 500 },
          { id: 'a2', name: 'Sapphire', type: 'credit', balance: 100 },
          { id: 'a3', name: 'Auto', type: 'loan', balance: 9000 },
          { id: 'a4', name: 'Checking', type: 'depository', balance: 50 },
        ],
      }],
    });
    expect(untrackedDebtAccounts(state).map((a) => a.id)).toEqual(['a1']);
    expect(debtFromAccount({ id: 'a1', name: 'Freedom', type: 'credit', balance: 500, liability: { apr: 27, minPayment: 40, dueDate: '2026-12-05' } }))
      .toMatchObject({ balance: 500, apr: 27, minPayment: 40, dueDay: 5, bankAccountId: 'a1' });
  });

  it('syncs again after 10 minutes away and never while a bank needs reconnecting', () => {
    expect(linkNeedsSync({ lastSync: null })).toBe(true);
    expect(linkNeedsSync({ lastSync: 1 }, 11 * 60e3)).toBe(true);
    expect(linkNeedsSync({ lastSync: 1 }, 5 * 60e3)).toBe(false);
    expect(linkNeedsSync({ lastSync: null, status: 'relink' })).toBe(false);
  });
});

describe('Klarna plans', () => {
  const k = (date, amount = 25) => ({ type: 'expense', name: 'KLARNA* NIKE', amount, date });

  it('finds a pay-in-4 plan and what is left', () => {
    const [plan] = detectKlarnaPlans([k('2026-11-01'), k('2026-11-15'), { type: 'expense', name: 'Shell', amount: 25, date: '2026-11-10' }], '2026-11-20');
    expect(plan).toMatchObject({ amount: 25, paid: 2, total: 4, remaining: 2, leftToPay: 50, nextDate: '2026-11-29', cadence: 'biweekly', guess: false });
  });

  it('drops finished and stale plans', () => {
    const done = ['2026-09-01', '2026-09-15', '2026-09-29', '2026-10-13'].map((d) => k(d));
    expect(detectKlarnaPlans(done, '2026-10-20')).toEqual([]);
    expect(detectKlarnaPlans([k('2026-08-01')], '2026-11-20')).toEqual([]);
  });

  it('separates two plans of the same amount and recognises monthly ones', () => {
    const two = ['2026-08-01', '2026-08-15', '2026-08-29', '2026-09-12', '2026-09-26'].map((d) => k(d));
    const plans = detectKlarnaPlans(two, '2026-10-01');
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ paid: 1, remaining: 3 });
    const monthly = detectKlarnaPlans([k('2026-09-05', 80), k('2026-10-05', 80), k('2026-11-05', 80)], '2026-11-20');
    expect(monthly[0]).toMatchObject({ cadence: 'monthly', total: null, leftToPay: null, nextDate: '2026-12-05' });
  });

  it('tracks a plan as a debt that pays down as instalments arrive', () => {
    const txns = [k('2026-11-01'), k('2026-11-15')];
    const [plan] = detectKlarnaPlans(txns, '2026-11-20');
    const debt = debtFromKlarna(plan);
    expect(debt).toMatchObject({ name: 'Klarna (4 × $25)', balance: 50, apr: 0, minPayment: 50, klarnaCadence: 'biweekly' });
    expect(klarnaBalance(debt, [...txns, k('2026-11-29')], '2026-11-30')).toBe(25);
    expect(klarnaBalance(debt, [...txns, k('2026-11-29'), k('2026-12-13')], '2026-12-14')).toBe(0);
    expect(klarnaBalance({ ...debt, klarnaCadence: 'monthly' }, txns, '2026-11-20')).toBeNull();
  });
});

describe('server/plaid', () => {
  const env = { PLAID_CLIENT_ID: 'cid', PLAID_SECRET: 'sandbox-secret', PLAID_ENV: 'sandbox' };

  it('encrypts tokens per scope', async () => {
    const sealed = await encryptToken(env, 'scopeA', 'access-sandbox-123');
    expect(sealed).not.toContain('access-sandbox');
    expect(await decryptToken(env, 'scopeA', sealed)).toBe('access-sandbox-123');
    await expect(decryptToken(env, 'scopeB', sealed)).rejects.toThrow();
    await expect(decryptToken({ ...env, PLAID_SECRET: 'other' }, 'scopeA', sealed)).rejects.toThrow();
  });

  it('hashes the sync code and validates the environment', async () => {
    const scope = await plaidScope('abc-123456');
    expect(scope).toMatch(/^[0-9a-f]{32}$/);
    expect(scope).not.toContain('abc');
    expect(plaidEnv({ PLAID_ENV: 'Production ' })).toBe('production');
    expect(plaidEnv({ PLAID_ENV: 'development' })).toBeNull();
  });

  it('flattens liabilities', () => {
    expect(pickLiabilities({
      credit: [{ account_id: 'c', aprs: [{ apr_type: 'cash_apr', apr_percentage: 29 }, { apr_type: 'purchase_apr', apr_percentage: 22.5 }], minimum_payment_amount: 40, next_payment_due_date: '2026-12-10' }],
      student: [{ account_id: 's', interest_rate_percentage: 5.5, minimum_payment_amount: 120, next_payment_due_date: '2026-12-01' }],
    })).toEqual({
      c: { apr: 22.5, minPayment: 40, dueDate: '2026-12-10' },
      s: { apr: 5.5, minPayment: 120, dueDate: '2026-12-01' },
    });
  });

  it('pages through /transactions/sync and restarts after a mid-pagination change', async () => {
    const pages = [
      { added: [{ transaction_id: 'x', account_id: 'a', amount: 5, date: '2026-11-01', name: 'X' }], modified: [], removed: [], next_cursor: 'p1', has_more: true, accounts: [{ account_id: 'a', type: 'depository', balances: { current: 10 } }] },
      { error_code: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' },
      { added: [{ transaction_id: 'x', account_id: 'a', amount: 5, date: '2026-11-01', name: 'X' }], modified: [], removed: [], next_cursor: 'p1', has_more: true, accounts: [] },
      { added: [], modified: [], removed: [{ transaction_id: 'old' }], next_cursor: 'p2', has_more: false, accounts: [{ account_id: 'a', type: 'depository', balances: { current: 11 } }] },
    ];
    const calls = [];
    const fakeFetch = async (url, init) => {
      calls.push(JSON.parse(init.body).cursor);
      const body = pages.shift();
      return { ok: !body.error_code, status: body.error_code ? 400 : 200, json: async () => body };
    };
    const out = await syncTransactions(env, 'tok', 'start', fakeFetch);
    expect(calls).toEqual(['start', 'p1', 'start', 'p1']);
    expect(out.added).toHaveLength(1);
    expect(out.added[0]).toMatchObject({ id: 'x', accountType: 'depository', amount: 5 });
    expect(out.removed).toEqual(['old']);
    expect(out.nextCursor).toBe('p2');
    expect(out.accounts[0].balance).toBe(11);
  });
});

describe('pending charges', () => {
  it('a pending charge that settles keeps its place, id and the person’s category, with the final amount', () => {
    let state = applyBankSync(baseState(), { itemId: 'item1', result: { added: [plaidTxn({ id: 'p1', pending: true, amount: 20 })], nextCursor: 'c1' } }, newId);
    const pending = state.transactions[0];
    expect(pending).toMatchObject({ pending: true, amount: 20, bankTxnId: 'p1' });
    state = { ...state, transactions: [{ ...pending, category: 'Entertainment', categoryEdited: true }] };
    const next = applyBankSync(state, {
      itemId: 'item1',
      result: { removed: ['p1'], added: [plaidTxn({ id: 'posted1', pendingId: 'p1', amount: 23.4, date: '2026-11-22' })], nextCursor: 'c2' },
    }, newId);
    expect(next.transactions).toHaveLength(1);
    expect(next.transactions[0]).toMatchObject({ id: pending.id, bankTxnId: 'posted1', amount: 23.4, date: '2026-11-22', category: 'Entertainment' });
    expect(next.transactions[0]).not.toHaveProperty('pending');
  });

  it('a pending charge matched to one typed by hand stays that one when it settles', () => {
    const manual = { id: 'm1', type: 'expense', name: 'Coffee', amount: 12.5, date: '2026-11-20', category: 'Food', source: 'manual' };
    let state = applyBankSync(baseState({ transactions: [manual] }), { itemId: 'item1', result: { added: [plaidTxn({ id: 'p1', pending: true })] } }, newId);
    expect(state.transactions).toEqual([expect.objectContaining({ id: 'm1', bankTxnId: 'p1' })]);
    state = applyBankSync(state, { itemId: 'item1', result: { removed: ['p1'], added: [plaidTxn({ id: 'posted1', pendingId: 'p1' })] } }, newId);
    expect(state.transactions).toEqual([expect.objectContaining({ id: 'm1', name: 'Coffee', bankTxnId: 'posted1', source: 'manual' })]);
  });

  it('a one-off pending-only read adds only pending charges and keeps the cursor', () => {
    const start = baseState({ bankLinks: [{ itemId: 'item1', institution: 'Chase', accounts: [], cursor: 'keep', lastSync: 5, status: 'ok' }] });
    const next = applyBankSync(start, {
      itemId: 'item1', at: 5,
      result: { added: [plaidTxn({ id: 'old', name: 'Deleted long ago' }), plaidTxn({ id: 'p2', pending: true, name: 'Gas' })], nextCursor: undefined, pendingOnly: true, pendingAware: true },
    }, newId);
    expect(next.transactions.map((t) => t.name)).toEqual(['Gas']);
    expect(next.bankLinks[0]).toMatchObject({ cursor: 'keep', pendingAware: true, lastSync: 5 });
  });

  it('remembers when balances were read live and when Plaid was asked to refresh', () => {
    const next = applyBankSync(baseState(), { itemId: 'item1', result: { added: [], balancesAt: 7, refreshedAt: 8 } }, newId);
    expect(next.bankLinks[0]).toMatchObject({ lastBalances: 7, lastRefresh: 8 });
  });
});

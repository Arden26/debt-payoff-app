import { describe, it, expect } from 'vitest';
import {
  keywordCategory, suggestCategory, buildCategoryHistory, findCategoryFixes, bankDetails, confidenceLabel,
} from '../categorySuggest.js';
import { reducer } from '../../context/FinanceContext.jsx';

const tx = (over) => ({ id: Math.random().toString(36).slice(2), type: 'expense', amount: 10, date: '2026-11-20', category: 'Other', ...over });

describe('keywordCategory', () => {
  it('knows common merchants', () => {
    expect(keywordCategory('NETFLIX.COM 866-579', 'expense').category).toBe('Subscriptions');
    expect(keywordCategory('SQ *STARBUCKS #1234', 'expense').category).toBe('Food');
    expect(keywordCategory('SHELL OIL 5744', 'expense').category).toBe('Transport');
    expect(keywordCategory('ACME CORP PAYROLL', 'income').category).toBe('Salary');
  });
  it('prefers a specific phrase over a general word or a shorter brand', () => {
    expect(keywordCategory('UBER EATS order', 'expense').category).toBe('Food');
    expect(keywordCategory('UBER TRIP', 'expense').category).toBe('Transport');
    expect(keywordCategory("SAM'S CLUB", 'expense').category).toBe('Shopping');
    expect(keywordCategory('Atlanta Gas Company', 'expense').category).toBe('Utilities');
  });
  it('matches whole words only', () => {
    expect(keywordCategory('Barnes and Noble', 'expense')?.category).not.toBe('Entertainment');
    expect(keywordCategory('xyz123', 'expense')).toBeNull();
  });
});

describe('bankDetails', () => {
  it('reads nested bank details, then flat ones', () => {
    expect(bankDetails({ bank: { merchant: 'Chipotle' } }).merchant).toBe('Chipotle');
    expect(bankDetails({ rawName: 'RAW' }).description).toBe('RAW');
  });
});

describe('suggestCategory', () => {
  it('uses the description from the bank when the name says nothing', () => {
    const s = suggestCategory(tx({ name: 'POS 4432', bank: { description: 'POS 4432 SPOTIFY USA' } }));
    expect(s.category).toBe('Subscriptions');
    expect(s.reasons[0]).toMatch(/description/);
  });
  it('uses the bank category, weighted by its confidence', () => {
    const hi = suggestCategory(tx({ name: 'Joe Co', bank: { bankCategory: 'FOOD_AND_DRINK', bankDetailed: 'FOOD_AND_DRINK_GROCERIES', bankConfidence: 'VERY_HIGH' } }));
    const lo = suggestCategory(tx({ name: 'Joe Co', bank: { bankCategory: 'FOOD_AND_DRINK', bankConfidence: 'LOW' } }));
    expect(hi.category).toBe('Food');
    expect(hi.confidence).toBeGreaterThan(lo.confidence);
    expect(hi.reasons[0]).toMatch(/groceries/);
  });
  it('agreeing signals are more confident than one', () => {
    const one = suggestCategory(tx({ name: 'NETFLIX' }));
    const two = suggestCategory(tx({ name: 'NETFLIX', bank: { bankCategory: 'ENTERTAINMENT', bankDetailed: 'ENTERTAINMENT_TV_AND_MOVIES', bankConfidence: 'HIGH' } }));
    expect(two.confidence).toBeGreaterThan(one.confidence);
  });
  it('your own past choices for a merchant beat the keyword rules', () => {
    const past = [1, 2, 3].map((i) => tx({ id: `p${i}`, name: 'Target #123', category: 'Food' }));
    const history = buildCategoryHistory(past);
    const s = suggestCategory(tx({ name: 'TARGET 00123' }), { history });
    expect(s.category).toBe('Food');
    expect(s.reasons[0]).toMatch(/You put this merchant in Food 3 times/);
  });
  it('a payment naming one of your debts is a Debt Payment', () => {
    const s = suggestCategory(tx({ name: 'CHASE SAPPHIRE AUTOPAY' }), { debts: [{ id: 'd1', name: 'Chase Sapphire', balance: 100 }] });
    expect(s.category).toBe('Debt Payment');
  });
  it('income gets income categories', () => {
    expect(suggestCategory(tx({ type: 'income', name: 'AMAZON REFUND' })).category).toBe('Refund');
  });
  it('returns null when nothing points anywhere', () => {
    expect(suggestCategory(tx({ name: 'Zqx' }))).toBeNull();
  });
});

describe('findCategoryFixes', () => {
  it('groups a merchant that looks miscategorized, biggest first', () => {
    const txs = [
      tx({ id: 'a', name: 'NETFLIX.COM', category: 'Entertainment', source: 'bank', amount: 15.49 }),
      tx({ id: 'b', name: 'NETFLIX.COM', category: 'Entertainment', source: 'bank', amount: 15.49, date: '2026-10-20' }),
      tx({ id: 'c', name: 'SHELL 5744', category: 'Other', amount: 40 }),
    ];
    const fixes = findCategoryFixes(txs);
    expect(fixes.map((f) => [f.name, f.from, f.to, f.ids.length])).toEqual([
      ['SHELL 5744', 'Other', 'Transport', 1],
      ['NETFLIX.COM', 'Entertainment', 'Subscriptions', 2],
    ]);
  });
  it('leaves your own choices alone unless your history clearly disagrees', () => {
    // A hand-entered "Starbucks" in Shopping: a keyword alone isn't enough to second-guess you.
    expect(findCategoryFixes([tx({ name: 'Starbucks', category: 'Shopping' })])).toEqual([]);
  });
  it('flags the odd one out when you usually categorize a merchant differently', () => {
    const txs = [
      ...[1, 2, 3].map((i) => tx({ id: `f${i}`, name: 'Corner Spot', category: 'Food' })),
      tx({ id: 'odd', name: 'CORNER SPOT', category: 'Shopping', source: 'bank' }),
    ];
    const fixes = findCategoryFixes(txs);
    expect(fixes).toHaveLength(1);
    expect(fixes[0]).toMatchObject({ ids: ['odd'], from: 'Shopping', to: 'Food' });
  });
  it('skips confirmed, edited and debt-linked transactions, and anything too old', () => {
    const txs = [
      tx({ name: 'NETFLIX', category: 'Entertainment', source: 'bank', categoryConfirmed: true }),
      tx({ name: 'NETFLIX', category: 'Entertainment', source: 'bank', categoryEdited: true }),
      tx({ name: 'SHELL', category: 'Debt Payment', debtId: 'd1' }),
      tx({ name: 'SHELL', category: 'Other', date: '2024-01-01' }),
    ];
    expect(findCategoryFixes(txs, { since: '2025-12-01' })).toEqual([]);
  });
});

describe('reducer', () => {
  const base = { transactions: [], debts: [], settings: {} };
  it('RECATEGORIZE moves the group and marks it as your choice', () => {
    const state = { ...base, transactions: [tx({ id: 'a', name: 'NETFLIX', category: 'Entertainment', source: 'bank' })] };
    const next = reducer(state, { type: 'RECATEGORIZE', ids: ['a'], category: 'Subscriptions' });
    expect(next.transactions[0]).toMatchObject({ category: 'Subscriptions', categoryEdited: true, categoryConfirmed: true });
    expect(findCategoryFixes(next.transactions)).toEqual([]);
  });
  it('RECATEGORIZE to Debt Payment links the debt without moving its balance', () => {
    const state = { ...base, debts: [{ id: 'd1', name: 'Chase Sapphire', balance: 500 }], transactions: [tx({ id: 'a', name: 'CHASE SAPPHIRE AUTOPAY', amount: 100 })] };
    const next = reducer(state, { type: 'RECATEGORIZE', ids: ['a'], category: 'Debt Payment' });
    expect(next.transactions[0]).toMatchObject({ debtId: 'd1', debtApplied: 0 });
    expect(next.debts[0].balance).toBe(500);
  });
  it('CONFIRM_CATEGORY stops the suggestion', () => {
    const state = { ...base, transactions: [tx({ id: 'a', name: 'NETFLIX', category: 'Entertainment', source: 'bank' })] };
    const next = reducer(state, { type: 'CONFIRM_CATEGORY', ids: ['a'] });
    expect(next.transactions[0].category).toBe('Entertainment');
    expect(findCategoryFixes(next.transactions)).toEqual([]);
  });
});

it('confidenceLabel', () => {
  expect(confidenceLabel(0.9)).toBe('Very likely');
  expect(confidenceLabel(0.65)).toBe('Likely');
  expect(confidenceLabel(0.5)).toBe('Maybe');
});

describe('with real bank details (server/plaid.js → bankSync)', () => {
  it('reads the description Plaid sends when the name is unhelpful', async () => {
    const { pickTransaction } = await import('../../../server/plaid.js');
    const { toAppTransaction } = await import('../bankSync.js');
    const raw = pickTransaction({
      transaction_id: 'x1', account_id: 'a1', amount: 12.5, date: '2026-11-20', name: 'SQ *J&M 8812',
      original_description: 'SQ *J&M 8812 STARBUCKS RESERVE SEATTLE WA', pending: false,
      personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE', confidence_level: 'LOW' },
    }, { a1: 'depository' });
    const t = { id: 'b1', ...toAppTransaction(raw) };
    expect(t.category).toBe('Shopping');
    const fixes = findCategoryFixes([t]);
    expect(fixes[0]).toMatchObject({ from: 'Shopping', to: 'Food' });
  });
});

describe('learning from your own categories', () => {
  const own = (id, name, category) => ({ id, type: 'expense', name, category, source: 'manual', amount: 20 });
  const mine = [own(1, 'Paws Vet', 'Personal'), own(2, 'City Vet Hospital', 'Personal'), own(3, 'Corner Books', 'Shopping')];
  const history = buildCategoryHistory(mine);

  it('files a new merchant like your similar ones', () => {
    const s = suggestCategory({ type: 'expense', name: 'SQ *LAKESIDE VET 0042' }, { history });
    expect(s.category).toBe('Personal');
    expect(s.sources).toContain('learned');
  });

  it('says nothing about words it has never seen, or payment noise', () => {
    expect(suggestCategory({ type: 'expense', name: 'POS PURCHASE ZORBLAT' }, { history })).toBeNull();
  });

  it('stays quiet when your own choices disagree about a word', () => {
    const mixed = buildCategoryHistory([own(1, 'Blue Heron', 'Food'), own(2, 'Blue Lagoon', 'Personal')]);
    expect(suggestCategory({ type: 'expense', name: 'Blue Qwerty' }, { history: mixed })).toBeNull();
  });
});

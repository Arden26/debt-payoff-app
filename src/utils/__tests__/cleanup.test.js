import { describe, it, expect } from 'vitest';
import { findDuplicates, mergeDuplicate, isReviewableIncome } from '../cleanup.js';
import { applyBankSync } from '../bankSync.js';

const t = (id, over = {}) => ({ id, type: 'expense', name: 'Netflix', amount: 15.49, date: '2026-11-03', category: 'Subscriptions', notes: '', ...over });

describe('findDuplicates', () => {
  it('groups identical entries, and lets the person keep them', () => {
    const txs = [t('a'), t('b', { notes: 'family plan' }), t('c', { date: '2026-12-03' }), t('d', { name: 'Spotify' })];
    const groups = findDuplicates(txs);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'exact', keepId: 'b' });
    expect(groups[0].items.map((x) => x.id)).toEqual(['a', 'b']);
    expect(findDuplicates(txs, [groups[0].key])).toEqual([]);
  });

  it('pairs a hand-entered payment with the bank’s copy of it', () => {
    const manual = t('m', { name: 'Debt Payment: Chase Visa', amount: 200, date: '2026-11-10', category: 'Debt Payment' });
    const bank = t('k', { name: 'Chase Credit Crd Autopay', amount: 200, date: '2026-11-11', category: 'Debt Payment', source: 'bank', bankTxnId: 'p1' });
    const otherSameAmount = t('x', { name: 'Grocery Outlet', amount: 200, date: '2026-11-10', category: 'Food' });
    const groups = findDuplicates([manual, bank, otherSameAmount]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ kind: 'bank', keepId: 'k' });
    expect(groups[0].items.map((x) => x.id).sort()).toEqual(['k', 'm']);
  });

  it('does not pair bank and cash entries that are days apart', () => {
    const manual = t('m', { date: '2026-11-01' });
    const bank = t('k', { date: '2026-11-06', source: 'bank', bankTxnId: 'p1' });
    expect(findDuplicates([manual, bank])).toEqual([]);
  });
});

describe('mergeDuplicate', () => {
  it('keeps one copy with the bank link, your wording and all notes', () => {
    const manual = t('m', { name: 'Gym', category: 'Personal', notes: 'annual' });
    const bank = t('k', { name: 'PLANET FITNESS', category: 'Other', source: 'bank', bankTxnId: 'p1', accountId: 'acc' });
    const other = t('z', { name: 'Coffee', amount: 4 });
    const [group] = findDuplicates([manual, bank, other].map((x) => ({ ...x, name: x.id === 'k' ? 'Gym Planet Fitness' : x.name })));
    const out = mergeDuplicate([manual, bank, other], group);
    expect(out).toHaveLength(2);
    expect(out.find((x) => x.id === 'k')).toMatchObject({ name: 'Gym', category: 'Personal', notes: 'annual', bankTxnId: 'p1', accountId: 'acc' });
  });

  it('does nothing if the group is already gone', () => {
    const txs = [t('a')];
    expect(mergeDuplicate(txs, { items: [t('a'), t('b')], keepId: 'a' })).toBe(txs);
  });
});

describe('bank deposits waiting for review', () => {
  const plaid = (id, amount, over = {}) => ({
    id, accountId: 'chk', accountType: 'depository', amount, date: '2026-11-20', name: id, pending: false,
    category: amount < 0 ? 'TRANSFER_IN' : 'FOOD_AND_DRINK', detailed: null, ...over,
  });
  let n = 0;
  const newId = () => `n${++n}`;
  const base = (settings = {}) => ({
    transactions: [], debts: [], bankInbox: [], settings,
    bankLinks: [{ itemId: 'i', institution: 'Bank', accounts: [], cursor: '' }],
  });

  it('holds deposits back when review is on, and counts spending as usual', () => {
    const result = { added: [plaid('dep', -500), plaid('lunch', 12)], modified: [], removed: [], nextCursor: 'c' };
    const on = applyBankSync(base({ reviewBankIncome: true }), { itemId: 'i', result }, newId);
    expect(on.transactions.map((x) => x.bankTxnId)).toEqual(['lunch']);
    expect(on.bankInbox.map((x) => x.bankTxnId)).toEqual(['dep']);
    const off = applyBankSync(base(), { itemId: 'i', result }, newId);
    expect(off.transactions).toHaveLength(2);
    expect(off.bankInbox).toEqual([]);
  });

  it('never brings back a skipped deposit, and follows bank changes while waiting', () => {
    const state = { ...base({ reviewBankIncome: true, ignoredBankTxns: ['old'] }), bankInbox: [{ id: 'w', bankTxnId: 'dep', amount: 500, date: '2026-11-20', type: 'income' }] };
    const out = applyBankSync(state, {
      itemId: 'i',
      result: { added: [plaid('old', -40)], modified: [plaid('dep', -480)], removed: [], nextCursor: 'c' },
    }, newId);
    expect(out.transactions).toEqual([]);
    expect(out.bankInbox).toEqual([expect.objectContaining({ bankTxnId: 'dep', amount: 480 })]);
    const removed = applyBankSync(out, { itemId: 'i', result: { added: [], modified: [], removed: ['dep'], nextCursor: 'd' } }, newId);
    expect(removed.bankInbox).toEqual([]);
  });

  it('knows which counted bank income still needs a decision', () => {
    expect(isReviewableIncome({ source: 'bank', type: 'income' })).toBe(true);
    expect(isReviewableIncome({ source: 'bank', type: 'income', approved: true })).toBe(false);
    expect(isReviewableIncome({ source: 'bank', type: 'income', categoryEdited: true })).toBe(false);
    expect(isReviewableIncome({ type: 'income' })).toBe(false);
  });
});

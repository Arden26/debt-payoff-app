import { describe, it, expect } from 'vitest';
import { pickTransaction, pickDetails, syncTransactions } from '../../../server/plaid.js';
import { toAppTransaction, applyBankSync, applyBankDetails, BANK_DETAILS_VERSION } from '../bankSync.js';
import { rowDetails, rowsToPreview } from '../csvParser.js';
import { bankCategoryLabel, accountsById, bankSummary, bankDetailRows, bankSearchText } from '../bankDetails.js';

// A Plaid /transactions/sync transaction with the extra fields banks send.
const rawPlaid = (over = {}) => ({
  transaction_id: 'tx1',
  account_id: 'acc-card',
  amount: 6.75,
  date: '2026-11-30',
  authorized_date: '2026-11-28',
  name: 'SQ *BLUE BOTTLE',
  original_description: 'SQ *BLUE BOTTLE COFFEE 0423 OAKLAND CA',
  merchant_name: 'Blue Bottle Coffee',
  website: 'bluebottlecoffee.com',
  logo_url: 'https://plaid-merchant-logos.plaid.com/blue_bottle.png',
  payment_channel: 'in store',
  pending: false,
  iso_currency_code: 'USD',
  check_number: null,
  location: { address: '300 Webster St', city: 'Oakland', region: 'CA', postal_code: '94607', country: 'US', lat: 37.8, lon: -122.27 },
  payment_meta: { payment_method: null, payment_processor: null, reference_number: '123' },
  personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE', confidence_level: 'VERY_HIGH' },
  counterparties: [
    { name: 'Blue Bottle Coffee', type: 'merchant', website: 'bluebottlecoffee.com' },
    { name: 'Square', type: 'payment_terminal' },
  ],
  ...over,
});

describe('pickDetails (server)', () => {
  it('keeps the useful extra facts with the names the category suggestions read', () => {
    expect(pickDetails(rawPlaid())).toEqual({
      merchant: 'Blue Bottle Coffee',
      description: 'SQ *BLUE BOTTLE COFFEE 0423 OAKLAND CA',
      bankCategory: 'FOOD_AND_DRINK',
      bankDetailed: 'FOOD_AND_DRINK_COFFEE',
      bankConfidence: 'VERY_HIGH',
      paymentChannel: 'in store',
      counterpartyType: 'merchant',
      paidVia: 'Square',
      website: 'bluebottlecoffee.com',
      authorizedDate: '2026-11-28',
      city: 'Oakland',
      region: 'CA',
      country: 'US',
    });
  });

  it('never passes on street address, coordinates, logos or reference numbers', () => {
    const json = JSON.stringify(pickDetails(rawPlaid()));
    expect(json).not.toMatch(/Webster|94607|37\.8|logo|123/);
  });

  it('leaves out what the bank didn’t send', () => {
    const bare = pickDetails({ transaction_id: 'x', amount: 1, date: '2026-11-01', name: 'ATM' });
    expect(bare).toEqual({ description: 'ATM' });
    // Same day authorised and posted isn't worth repeating; a foreign currency is.
    expect(pickDetails(rawPlaid({ authorized_date: '2026-11-30', iso_currency_code: 'EUR' })))
      .toMatchObject({ currency: 'EUR' });
    expect(pickDetails(rawPlaid({ authorized_date: '2026-11-30' })).authorizedDate).toBeUndefined();
  });

  it('records checks and payment methods', () => {
    const d = pickDetails(rawPlaid({ payment_channel: 'other', check_number: '1042', payment_meta: { payment_method: 'ACH' }, counterparties: [] }));
    expect(d).toMatchObject({ paymentChannel: 'other', checkNumber: '1042', paymentMethod: 'ACH' });
  });

  it('pickTransaction carries the details', () => {
    expect(pickTransaction(rawPlaid(), { 'acc-card': 'credit' })).toMatchObject({
      id: 'tx1', accountType: 'credit', name: 'Blue Bottle Coffee', details: { city: 'Oakland' },
    });
  });

  it('asks Plaid for the bank’s original description', async () => {
    const bodies = [];
    const fakeFetch = async (url, init) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ added: [rawPlaid()], modified: [], removed: [], next_cursor: 'c', has_more: false, accounts: [] }) };
    };
    const out = await syncTransactions({ PLAID_ENV: 'sandbox', PLAID_CLIENT_ID: 'id', PLAID_SECRET: 's' }, 'tok', '', fakeFetch);
    expect(bodies[0].options).toEqual({ include_original_description: true });
    expect(out.added[0].details.description).toMatch(/OAKLAND CA/);
  });
});

const appTxn = (over = {}) => ({ ...pickTransaction(rawPlaid(over), { 'acc-card': 'credit' }) });

describe('bank details in the app', () => {
  it('toAppTransaction stores them under t.bank', () => {
    const t = toAppTransaction(appTxn());
    expect(t.bank).toMatchObject({ merchant: 'Blue Bottle Coffee', bankDetailed: 'FOOD_AND_DRINK_COFFEE' });
    expect(t.date).toBe('2026-11-30'); // still the posted date, so months add up as before
  });

  const state = (over = {}) => ({
    transactions: [], debts: [],
    bankLinks: [{ itemId: 'item1', institution: 'Chase', accounts: [], cursor: 'old', lastSync: 1, status: 'ok' }],
    ...over,
  });
  let n = 0;
  const newId = () => `id${++n}`;

  it('a hand-entered match picks up the bank details too', () => {
    const manual = { id: 'm1', type: 'expense', name: 'Coffee', amount: 6.75, date: '2026-11-29', category: 'Food' };
    const s = applyBankSync(state({ transactions: [manual] }), { itemId: 'item1', result: { added: [appTxn()], accounts: [] } }, newId);
    expect(s.transactions[0]).toMatchObject({ id: 'm1', name: 'Coffee', bank: { city: 'Oakland' } });
  });

  it('a first sync from scratch marks the link as having details; a later one doesn’t', () => {
    const fresh = applyBankSync(state({ bankLinks: [{ itemId: 'item1', accounts: [], cursor: '' }] }), { itemId: 'item1', result: { added: [], nextCursor: 'c' } }, newId);
    expect(fresh.bankLinks[0].detailsVersion).toBe(BANK_DETAILS_VERSION);
    const later = applyBankSync(state(), { itemId: 'item1', result: { added: [], nextCursor: 'c' } }, newId);
    expect(later.bankLinks[0].detailsVersion).toBeUndefined();
  });

  it('applyBankDetails fills in older transactions and changes nothing else', () => {
    const old = { id: 'a', bankTxnId: 'tx1', source: 'bank', type: 'expense', name: 'My coffee', amount: 6.75, date: '2026-11-30', category: 'Food', categoryEdited: true };
    const s0 = state({ transactions: [old], bankInbox: [] });
    const result = { added: [appTxn(), appTxn({ transaction_id: 'deleted-one' })], removed: ['tx1'] };
    const s1 = applyBankDetails(s0, { result });
    expect(s1.transactions).toHaveLength(1); // the deleted one doesn't come back, the removed one stays
    expect(s1.transactions[0]).toEqual({ ...old, bank: expect.objectContaining({ merchant: 'Blue Bottle Coffee' }) });
    expect(applyBankDetails(s0, { result: { added: [] } })).toBe(s0);
  });
});

describe('CSV extra columns', () => {
  const mapping = { date: 'Date', desc: 'Description', amountMode: 'single', amount: 'Amount', category: null };

  it('keeps the description and other columns, skipping balances and account numbers', () => {
    const row = { Date: '11/30/2026', Description: 'BLUE BOTTLE OAKLAND', Amount: '-6.75', Balance: '1,200.00', 'Account Number': '12345678', Type: 'Debit card', Memo: 'coffee', Empty: '' };
    expect(rowDetails(row, mapping)).toEqual({ description: 'BLUE BOTTLE OAKLAND', extra: { Type: 'Debit card', Memo: 'coffee' } });
    const [t] = rowsToPreview([row], mapping);
    expect(t.bank.extra.Memo).toBe('coffee');
  });
});

describe('bankDetails formatting', () => {
  const accounts = accountsById([{ institution: 'Chase', accounts: [{ id: 'acc-card', shortName: 'Freedom', mask: '1234', type: 'credit' }] }]);
  const t = { ...toAppTransaction(appTxn()), name: 'Blue Bottle Coffee', category: 'Food' };

  it('labels Plaid categories in plain words', () => {
    expect(bankCategoryLabel('FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE')).toBe('Food and drink › Coffee');
    expect(bankCategoryLabel('GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE')).toBe('General merchandise › Other general merchandise');
    expect(bankCategoryLabel('INCOME', 'INCOME_OTHER')).toBe('Income');
    expect(bankCategoryLabel(null, null)).toBe('');
  });

  it('summarises where, which card and when it was bought', () => {
    expect(bankSummary(t, accounts)).toEqual(['In store, Oakland, CA', 'Freedom ••1234', 'bought Nov 28']);
    expect(bankSummary({ name: 'x' }, accounts)).toEqual([]);
  });

  it('lists the details without repeating the name', () => {
    const rows = Object.fromEntries(bankDetailRows(t, accounts));
    expect(rows.Merchant).toBeUndefined();
    expect(rows['On your statement']).toMatch(/OAKLAND CA/);
    expect(rows.Account).toBe('Freedom ••1234 (Chase)');
    expect(rows.Date).toBe('Bought Nov 28, posted Nov 30');
    expect(rows['How you paid']).toBe('In store · via Square');
    expect(rows['Bank’s category']).toBe('Food and drink › Coffee (bank is very sure)');
  });

  it('makes merchant, statement text and city searchable', () => {
    expect(bankSearchText(t)).toMatch(/oakland/);
    expect(bankSearchText({ name: 'x' })).toBe('');
  });
});

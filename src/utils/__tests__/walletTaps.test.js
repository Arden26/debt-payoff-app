import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import { applyWalletTaps, sameWalletPurchase, sameMerchant } from '../walletTaps.js';
import { applyBankSync } from '../bankSync.js';
import { mergeStates } from '../syncMerge.js';
import { toISODate } from '../formatters.js';
import {
  parseAmount, readTap, ensureWalletSchema, createKey, userForKey, addTap, unclaimedTaps, claimTaps,
  keyStatus, removeKey, noteSkipped, MAX_TAPS_PER_DAY,
} from '../../../server/walletTaps.js';
import { tapShortcut, toPlist } from '../../../scripts/shortcut/tapShortcut.mjs';

let n = 0;
const newId = () => `id${++n}`;
const AT = new Date(2026, 11, 20, 12, 30).getTime();
const DAY = toISODate(new Date(AT));
const tap = (over = {}) => ({ id: 'wt_00000000000000000001', amount: 4.5, merchant: 'Blue Bottle', card: 'Chase Visa', at: AT, ...over });
const base = (over = {}) => ({
  transactions: [],
  debts: [],
  bankLinks: [{ itemId: 'item1', institution: 'Chase', accounts: [], cursor: '', lastSync: null, status: 'ok' }],
  settings: {},
  ...over,
});
const plaid = (over = {}) => ({
  id: 'tx1', accountId: 'acc', accountType: 'credit', amount: 4.5, date: DAY,
  name: 'BLUE BOTTLE COFFEE #12', pending: true, category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE', ...over,
});

describe('Apple Pay taps → transactions', () => {
  it('adds a tap as an expense on the day it happened, with a category from the merchant', () => {
    const { state, added, ids } = applyWalletTaps(base(), [tap({ merchant: 'Starbucks' })], newId);
    expect(added).toBe(1);
    expect(ids).toEqual(['wt_00000000000000000001']);
    expect(state.transactions[0]).toMatchObject({
      type: 'expense', name: 'Starbucks', amount: 4.5, date: DAY, source: 'wallet', walletTapId: 'wt_00000000000000000001', card: 'Chase Visa',
    });
    expect(state.transactions[0].category).toBe('Food');
  });

  it('adding the same tap again changes nothing, even after it was deleted', () => {
    const once = applyWalletTaps(base(), [tap()], newId).state;
    const again = applyWalletTaps(once, [tap()], newId);
    expect(again.added).toBe(0);
    expect(again.state).toBe(once);
    expect(again.ids).toEqual(['wt_00000000000000000001']); // still claimed on the server
    const deleted = { ...once, transactions: [], deletedTransactions: once.transactions };
    expect(applyWalletTaps(deleted, [tap()], newId).added).toBe(0);
  });

  it('a tap with no merchant is "Apple Pay"; a tap with no amount is ignored', () => {
    const { state } = applyWalletTaps(base(), [tap({ merchant: '' }), tap({ id: 'wt_00000000000000000002', amount: 0 })], newId);
    expect(state.transactions.map((t) => t.name)).toEqual(['Apple Pay']);
  });

  it('bank first, tap later: the tap only marks the bank line, nothing is added', () => {
    const synced = applyBankSync(base(), { itemId: 'item1', result: { added: [plaid()] } }, newId);
    const { state, added, matched } = applyWalletTaps(synced, [tap()], newId);
    expect(added).toBe(0);
    expect(matched).toBe(1);
    expect(state.transactions).toHaveLength(1);
    expect(state.transactions[0]).toMatchObject({ bankTxnId: 'tx1', walletTapId: 'wt_00000000000000000001' });
  });
});

describe('Apple Pay tap, then the bank: counted once', () => {
  it('the bank charge takes over the tap: same entry, bank id, still one transaction', () => {
    const tapped = applyWalletTaps(base(), [tap()], newId).state;
    tapped.transactions[0].category = 'Coffee'; // the person's own category stays
    const synced = applyBankSync(tapped, { itemId: 'item1', result: { added: [plaid()] } }, newId);
    expect(synced.transactions).toHaveLength(1);
    expect(synced.transactions[0]).toMatchObject({ source: 'wallet', bankTxnId: 'tx1', amount: 4.5, category: 'Coffee', pending: true });
  });

  it('a tip added later: the bank amount wins when it is a little higher at the same merchant', () => {
    const tapped = applyWalletTaps(base(), [tap({ amount: 40, merchant: 'Nopa' })], newId).state;
    const synced = applyBankSync(tapped, { itemId: 'item1', result: { added: [plaid({ amount: 48, name: 'NOPA SAN FRANCISCO' })] } }, newId);
    expect(synced.transactions).toHaveLength(1);
    expect(synced.transactions[0]).toMatchObject({ amount: 48, bankTxnId: 'tx1', walletTapId: 'wt_00000000000000000001' });
  });

  it('a different, bigger charge elsewhere is not taken for the tap', () => {
    const tapped = applyWalletTaps(base(), [tap({ amount: 40, merchant: 'Nopa' })], newId).state;
    const synced = applyBankSync(tapped, { itemId: 'item1', result: { added: [plaid({ amount: 48, name: 'SHELL OIL' })] } }, newId);
    expect(synced.transactions).toHaveLength(2);
  });

  it('when the pending charge settles, it is still the one tap entry', () => {
    const tapped = applyWalletTaps(base(), [tap()], newId).state;
    const pending = applyBankSync(tapped, { itemId: 'item1', result: { added: [plaid()] } }, newId);
    const settled = applyBankSync(pending, {
      itemId: 'item1',
      result: { added: [plaid({ id: 'tx2', pending: false, pendingId: 'tx1' })], removed: ['tx1'] },
    }, newId);
    expect(settled.transactions).toHaveLength(1);
    expect(settled.transactions[0]).toMatchObject({ bankTxnId: 'tx2', walletTapId: 'wt_00000000000000000001', source: 'wallet' });
    expect(settled.transactions[0].pending).toBeUndefined();
  });

  it('matching rules', () => {
    const t = { type: 'expense', amount: 10, date: '2026-12-20', name: 'Blue Bottle' };
    expect(sameWalletPurchase(t, { type: 'expense', amount: 10, date: '2026-12-23', name: 'x' })).toBe(true);
    expect(sameWalletPurchase(t, { type: 'expense', amount: 10, date: '2026-12-24', name: 'x' })).toBe(false);
    expect(sameWalletPurchase(t, { type: 'expense', amount: 13, date: '2026-12-20', name: 'BLUE BOTTLE' })).toBe(true);
    expect(sameWalletPurchase(t, { type: 'expense', amount: 13.5, date: '2026-12-20', name: 'BLUE BOTTLE' })).toBe(false);
    expect(sameWalletPurchase(t, { type: 'expense', amount: 9, date: '2026-12-20', name: 'BLUE BOTTLE' })).toBe(false);
    expect(sameMerchant('SQ *BLUE BOTTLE #1', 'Blue Bottle')).toBe(true);
  });
});

describe('two devices', () => {
  it('a tap added on both phones before either claimed it is kept once', () => {
    const a = applyWalletTaps(base(), [tap()], () => 'a1').state;
    const b = applyWalletTaps(base(), [tap()], () => 'b1').state;
    const merged = mergeStates(base(), a, b);
    expect(merged.transactions).toHaveLength(1);
  });
});

describe('what the shortcut sends', () => {
  it('reads amounts however iPhone writes them', () => {
    expect(parseAmount('$4.50')).toBe(4.5);
    expect(parseAmount('4.50 USD')).toBe(4.5);
    expect(parseAmount('€4,50')).toBe(4.5);
    expect(parseAmount('1,234.56')).toBe(1234.56);
    expect(parseAmount('1.234,56 €')).toBe(1234.56);
    expect(parseAmount('$1,234')).toBe(1234);
    expect(parseAmount(12.345)).toBe(12.35);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount(' ')).toBeNull();
    expect(parseAmount('$999,999')).toBeNull();
  });

  it('falls back to the whole transaction text when the fields are blank', () => {
    expect(readTap({ amount: '$3.25', merchant: ' Blue Bottle ', card: 'Apple Card' })).toEqual({ amount: 3.25, merchant: 'Blue Bottle', card: 'Apple Card' });
    expect(readTap({ amount: '', merchant: '', raw: 'Blue Bottle $3.25' })).toEqual({ amount: 3.25, merchant: 'Blue Bottle', card: '' });
    expect(readTap({ amount: '0', merchant: ' ' })).toBeNull();
    expect(readTap(null)).toBeNull();
  });
});

describe('the shortcut file', () => {
  it('is a plist that posts the tap with the key from the import question', () => {
    const s = tapShortcut('https://example.test');
    const [keyAction, post] = s.WFWorkflowActions;
    expect(s.WFWorkflowImportQuestions[0]).toMatchObject({ ActionIndex: 0, ParameterKey: 'WFTextActionText' });
    expect(keyAction.WFWorkflowActionIdentifier).toBe('is.workflow.actions.gettext');
    const p = post.WFWorkflowActionParameters;
    expect(p).toMatchObject({ WFURL: 'https://example.test/api/wallet-tap', WFHTTPMethod: 'POST', WFHTTPBodyType: 'JSON' });
    const auth = p.WFHTTPHeaders.Value.WFDictionaryFieldValueItems[0].WFValue.Value;
    expect(auth.attachmentsByRange['{7, 1}']).toMatchObject({ OutputUUID: keyAction.WFWorkflowActionParameters.UUID });
    const keys = p.WFJSONValues.Value.WFDictionaryFieldValueItems.map((f) => f.WFKey.Value.string);
    expect(keys).toEqual(['amount', 'merchant', 'card', 'raw']);
    const xml = toPlist(s);
    expect(xml).toContain('<key>WFWorkflowActions</key>');
    expect(toPlist({ a: '<&>', b: true, c: [] })).toContain('<string>&lt;&amp;&gt;</string>');
  });
});

// ── Server, on a real SQLite ──────────────────────────────────────────────────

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
  return { prepare: (q) => stmt(q), batch: async (list) => { for (const s of list) await s.run(); }, raw: sql };
}

withDb('tap keys and the tap queue', () => {
  it('a key adds taps for its own account only; claimed taps are not handed out again', async () => {
    const db = fakeD1();
    await ensureWalletSchema(db);
    const key = await createKey(db, 'u1');
    await createKey(db, 'u2');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await userForKey(db, key)).toBe('u1');
    expect(await userForKey(db, 'f'.repeat(64))).toBeNull();
    expect(await userForKey(db, 'nope')).toBeNull();

    await addTap(db, 'u1', { amount: 4.5, merchant: 'Blue Bottle', card: '' }, AT);
    const taps = await unclaimedTaps(db, 'u1');
    expect(taps).toHaveLength(1);
    expect(taps[0]).toMatchObject({ amount: 4.5, merchant: 'Blue Bottle', at: AT });
    expect(await unclaimedTaps(db, 'u2')).toEqual([]);
    expect((await keyStatus(db, 'u1')).lastUsed).toBe(AT);

    await claimTaps(db, 'u2', [taps[0].id]); // someone else's claim does nothing
    expect(await unclaimedTaps(db, 'u1')).toHaveLength(1);
    await claimTaps(db, 'u1', [taps[0].id, 'bad id']);
    expect(await unclaimedTaps(db, 'u1')).toEqual([]);
  });

  it('a new key replaces the old one; turning off removes it', async () => {
    const db = fakeD1();
    await ensureWalletSchema(db);
    const old = await createKey(db, 'u1');
    const fresh = await createKey(db, 'u1');
    expect(await userForKey(db, old)).toBeNull();
    expect(await userForKey(db, fresh)).toBe('u1');
    await noteSkipped(db, 'u1', { amount: '', merchant: '' }, AT);
    expect(await keyStatus(db, 'u1')).toMatchObject({ on: true, lastUsed: AT, lastSkipped: '{"amount":"","merchant":""}' });
    await removeKey(db, 'u1');
    expect(await userForKey(db, fresh)).toBeNull();
    expect((await keyStatus(db, 'u1')).on).toBe(false);
  });

  it('stops after a day’s worth of taps', async () => {
    const db = fakeD1();
    await ensureWalletSchema(db);
    for (let i = 0; i < MAX_TAPS_PER_DAY; i += 1) db.raw.prepare('INSERT INTO wallet_taps (id, user_id, amount, at) VALUES (?, ?, 1, ?)').run(`wt_${i}`, 'u1', AT);
    expect(await addTap(db, 'u1', { amount: 1 }, AT + 1000)).toEqual({ error: 'too_many' });
  });
});

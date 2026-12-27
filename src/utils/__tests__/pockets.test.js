import { describe, it, expect } from 'vitest';
import { INITIAL_STATE, stampedReducer } from '../../context/financeState.js';
import { moneyOnHand, moneyTotal, safeToSpend, cashForecast } from '../freedom.js';
import { pocketList, cashOf, cashNeeded } from '../pockets.js';
import { mergeStates } from '../syncMerge.js';
import { mergeAccounts } from '../accountMerge.js';
import { todayISO, addDays } from '../formatters.js';

const today = todayISO();
const due = addDays(today, 3);
const bank = (checking, savings) => [{ itemId: 'i', institution: 'Bank', lastSync: Date.now(), accounts: [
  { id: 'c', type: 'depository', subtype: 'checking', available: checking },
  ...(savings != null ? [{ id: 's', type: 'depository', subtype: 'savings', balance: savings }] : []),
] }];
const rent = { id: 'rent', name: 'Rent', type: 'bill', amount: 800, frequency: 'monthly', nextDate: due, category: 'Housing', isActive: true };
const pay = { id: 'pay', name: 'Pay', type: 'income', amount: 1000, frequency: 'biweekly', nextDate: addDays(today, 7), category: 'Salary', isActive: true };
const base = (over = {}) => ({ ...INITIAL_STATE, bankLinks: bank(1000), recurringItems: [rent, pay], ...over });
const run = (s, ...actions) => actions.reduce(stampedReducer, s);
const pocket = (s, name = 'Rent') => pocketList(s).find((p) => p.name === name);
const free = (s) => safeToSpend(s, { today }).fromMoney.total;
const total = (s) => moneyTotal(s, { today }).total;
const addRent = (amount, more = {}) => ({ type: 'ADD_POCKET', payload: { name: 'Rent', billId: 'rent', ...more }, amount, fromHave: more.fromHave });

describe('the total', () => {
  it('adds cash, pockets and savings to the bank', () => {
    const s = run(base({ savingsGoals: [{ id: 'g', name: 'Trip', targetAmount: 900, currentAmount: 200 }] }), { type: 'SET_CASH', amount: 150 }, addRent(500));
    expect(total(s)).toBe(1850);
    expect(moneyOnHand(s, { today }).amount).toBe(1150); // only bank and loose cash can be spent
  });

  it('counts savings once when the goals live in a connected savings account, checking, or apart', () => {
    const goals = [{ id: 'g', name: 'Trip', targetAmount: 900, currentAmount: 200 }];
    const s = base({ bankLinks: bank(1000, 250), savingsGoals: goals });
    expect(total(s)).toBe(1250);
    const kept = (v) => run(s, { type: 'UPDATE_SETTINGS', payload: { savingsKept: v } });
    expect(total(kept('apart'))).toBe(1450);
    expect(total(kept('checking'))).toBe(1250);
    expect(free(kept('checking'))).toBe(free(s) - 200); // it's in checking, but not to spend
    expect(free(kept('apart'))).toBe(free(s));
  });

  it('a typed amount already holds the loose cash', () => {
    const s = run(base({ settings: { ...INITIAL_STATE.settings, onHand: { amount: 700, at: addDays(today, -1) } } }), { type: 'SET_CASH', amount: 150 });
    expect(total(s)).toBe(700);
  });

  it('knows nothing until there is something to count', () => {
    expect(moneyTotal(INITIAL_STATE, { today }).ready).toBe(false);
  });
});

describe('pockets and Safe to spend', () => {
  it('a cash pocket covers its bill, and never raises spending beyond it', () => {
    const s = base();
    const covered = run(s, addRent(500));
    expect(free(covered)).toBe(free(s) + 500);
    expect(free(run(s, addRent(2000)))).toBe(free(s) + 800);
    expect(free(run(s, { type: 'ADD_POCKET', payload: { name: 'Gifts' }, amount: 300 }))).toBe(free(s));
    const low = (x) => cashForecast(x, { today }).days.find((d) => d.date === due).balance;
    expect(low(covered)).toBe(low(s) + 500);
  });

  it('a pocket kept in the bank is held, not added', () => {
    const s = base();
    const b = run(s, addRent(500, { inBank: true }));
    expect(total(b)).toBe(1000);
    expect(free(b)).toBe(free(s)); // the bill was held already; not twice
    expect(free(run(s, { type: 'ADD_POCKET', payload: { name: 'Gifts', inBank: true }, amount: 300 }))).toBe(free(s) - 300);
    expect(cashForecast(b, { today }).low.balance).toBe(cashForecast(s, { today }).low.balance);
  });

  it('moving cash or typed money into a pocket keeps the total and logs nothing', () => {
    const cash = run(base(), { type: 'SET_CASH', amount: 600 });
    const moved = run(cash, addRent(500, { fromHave: true }));
    expect([total(moved), cashOf(moved).amount, moved.transactions.length]).toEqual([1600, 100, 0]);
    const typed = base({ settings: { ...INITIAL_STATE.settings, onHand: { amount: 700, at: today } } });
    const t2 = run(typed, addRent(500, { fromHave: true }));
    expect([total(t2), moneyOnHand(t2, { today }).amount]).toEqual([700, 200]);
    const back = run(t2, { type: 'MOVE_POCKET', id: pocket(t2).id, amount: -900, withHave: true });
    expect([total(back), moneyOnHand(back, { today }).amount, pocket(back).balance]).toEqual([700, 700, 0]);
  });

  it('deleting a pocket puts its money back in what you have', () => {
    const s = run(base(), addRent(500));
    const gone = run(s, { type: 'DELETE_POCKET', id: pocket(s).id });
    expect([total(gone), cashOf(gone).amount, pocketList(gone).length]).toEqual([1500, 500, 0]);
  });
});

describe('paying a bill from its pocket', () => {
  it('ticking the bill empties the pocket once; deleting the payment fills it again', () => {
    const s = run(base(), addRent(900));
    const paid = run(s, { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(pocket(paid).balance).toBe(100);
    expect(paid.transactions).toHaveLength(1);
    expect(paid.transactions[0]).toMatchObject({ amount: 800, fromPocket: 800, recurringId: 'rent' });
    expect(pocket(run(paid, { type: 'REFRESH' }, { type: 'SET_CASH', amount: 5 })).balance).toBe(100);
    const undone = run(paid, { type: 'DELETE_TRANSACTION', id: paid.transactions[0].id });
    expect(pocket(undone).balance).toBe(900);
    expect(undone.recurringItems.find((r) => r.id === 'rent').nextDate).toBe(due);
  });

  it('a payment typed by hand counts too, and only its rest leaves the typed amount', () => {
    const typed = base({ settings: { ...INITIAL_STATE.settings, onHand: { amount: 1000, at: addDays(today, -2) } } });
    const s = run(typed, addRent(500));
    const paid = run(s, { type: 'ADD_TRANSACTION', payload: { type: 'expense', name: 'Rent', amount: 800, date: today, category: 'Housing' } });
    expect(pocket(paid).balance).toBe(0);
    expect(moneyOnHand(paid, { today }).amount).toBe(700);
    expect(total(paid)).toBe(700);
  });

  it('a bank payment leaves a cash pocket alone but empties one kept in the bank', () => {
    const txn = { id: 'b1', type: 'expense', name: 'Rent', amount: 800, date: today, category: 'Housing', source: 'bank', bankTxnId: 'x' };
    const pays = (more) => {
      const s = run(base(), addRent(900, more));
      return pocket(run({ ...s, transactions: [txn] }, { type: 'REFRESH' })).balance;
    };
    expect(pays({})).toBe(900);
    // Already in the data and only now matched to the bill.
    expect(pays({ inBank: true })).toBe(100);
  });

  it('earlier payments never touch a pocket made later', () => {
    const paid = run(base(), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(pocket(run(paid, addRent(500), { type: 'REFRESH' })).balance).toBe(500);
  });

  it('an edited amount is taken again, and "not from this pocket" sticks', () => {
    const paid = run(base(), addRent(900), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    const t = paid.transactions[0];
    expect(pocket(run(paid, { type: 'UPDATE_TRANSACTION', payload: { ...t, amount: 850 } })).balance).toBe(50);
    const not = run(paid, { type: 'POCKET_NOT_USED', txnId: t.id });
    expect(pocket(not).balance).toBe(900);
    expect(pocket(run(not, { type: 'UPDATE_TRANSACTION', payload: { ...not.transactions[0], amount: 850 } })).balance).toBe(900);
  });

  it('one bill has one pocket', () => {
    const s = run(base(), addRent(100), { type: 'ADD_POCKET', payload: { name: 'Rent jar', billId: 'rent' }, amount: 50 });
    expect(pocketList(s).map((p) => p.billId)).toEqual(['', 'rent']);
  });

  it('counting a pocket again sets what is in it now', () => {
    const paid = run(base(), addRent(900), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(pocket(run(paid, { type: 'UPDATE_POCKET', id: pocket(paid).id, changes: { name: 'Rent' }, balance: 40 })).balance).toBe(40);
  });
});

describe('two devices, two accounts, old data', () => {
  it('money added on two devices both counts', () => {
    const s = run(base(), addRent(100));
    const id = pocket(s).id;
    const a = run(s, { type: 'MOVE_POCKET', id, amount: 50 });
    const b = run(s, { type: 'MOVE_POCKET', id, amount: 30 });
    expect(pocket({ ...INITIAL_STATE, ...mergeStates(s, a, b) }).balance).toBe(180);
  });

  it('joining accounts keeps the kept pocket’s money', () => {
    const mine = run(base(), addRent(300));
    const theirs = run(base(), addRent(900), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    const { data } = mergeAccounts(mine, theirs, { [`pockets:${pocket(theirs).id}`]: true });
    expect(pocket(data).balance).toBe(300);
    const { data: both } = mergeAccounts({ ...mine, pockets: [] }, theirs);
    expect(pocket(both).balance).toBe(100);
  });

  it('data from before pockets opens unchanged', () => {
    const { pockets, ...old } = base(); // eslint-disable-line no-unused-vars
    const s = stampedReducer(INITIAL_STATE, { type: 'HYDRATE', payload: old });
    expect(s.pockets).toEqual([]);
    expect(total(old)).toBe(1000);
  });
});

describe('bills paid in cash', () => {
  const cashRent = { ...rent, payWith: 'cash' };
  const start = () => run(base({ recurringItems: [cashRent, pay] }), { type: 'SET_CASH', amount: 1000 });
  const paidTxn = (s) => s.transactions.find((t) => t.recurringId === 'rent');

  it('come out of loose cash when paid, and go back when deleted', () => {
    const s = start();
    const paid = run(s, { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(cashOf(paid).amount).toBe(200);
    expect(total(paid)).toBe(total(s) - 800);
    expect(cashOf(run(paid, { type: 'DELETE_TRANSACTION', id: paidTxn(paid).id })).amount).toBe(1000);
  });

  it('use their own pocket first', () => {
    const paid = run(start(), addRent(300), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(pocket(paid).balance).toBe(0);
    expect(cashOf(paid).amount).toBe(500);
  });

  it('follow an edited amount, and a new count of the cash is what you have now', () => {
    const paid = run(start(), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    const edited = run(paid, { type: 'UPDATE_TRANSACTION', payload: { ...paidTxn(paid), amount: 700 } });
    expect(cashOf(edited).amount).toBe(300);
    expect(cashOf(run(edited, { type: 'SET_CASH', amount: 50 })).amount).toBe(50);
  });

  it('leave cash alone when paid by card, or when the bank shows it paid', () => {
    const card = run(base(), { type: 'SET_CASH', amount: 1000 }, { type: 'MARK_RECURRING_PAID', id: 'rent' });
    expect(cashOf(card).amount).toBe(1000);
    const paid = run(start(), { type: 'MARK_RECURRING_PAID', id: 'rent' });
    const byBank = run(paid, { type: 'UPDATE_TRANSACTION', payload: { ...paidTxn(paid), source: 'bank' } });
    expect(cashOf(byBank).amount).toBe(1000);
  });

  it('a payment made before the bill was set to cash is not taken twice', () => {
    const paid = run(base(), { type: 'SET_CASH', amount: 1000 }, { type: 'MARK_RECURRING_PAID', id: 'rent' });
    const later = run(paid, { type: 'UPDATE_RECURRING', payload: { ...paid.recurringItems[0], payWith: 'cash' } }, { type: 'ADD_TRANSACTION', payload: { type: 'expense', name: 'Tea', amount: 4, date: today, category: 'Food' } });
    expect(cashOf(later).amount).toBe(1000);
  });

  it('cashNeeded compares what is due with cash and the bill\'s pocket', () => {
    const s = run(start(), addRent(300));
    expect(cashNeeded(s, addDays(today, 30))).toMatchObject({ need: 800, have: 1300 });
    expect(cashNeeded(base(), addDays(today, 30))).toBeNull();
  });
});

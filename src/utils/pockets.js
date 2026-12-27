/**
 * Cash and pockets: money you have that isn't (or isn't only) your bank balance.
 *
 * state.pockets:
 *   { id: 'cash', kind: 'cash', name: 'Cash', put, at }      the loose cash you hold. Spendable.
 *   { id, name, icon, put, billId?, inBank? }                money kept for something. Never spendable.
 *
 *  - `put` is everything put in less everything taken out. What bills used is read from the
 *    payments themselves (transaction.pocketId + fromPocket), so deleting or editing a payment
 *    gives the money back without any bookkeeping.
 *  - `billId`: the recurring bill it pays. That much of the bill isn't held from Safe to spend a
 *    second time (coverBills), and paying the bill empties the pocket (drawFromPockets).
 *  - `inBank`: the money is still inside your checking balance. It isn't added to the total, and
 *    Safe to spend holds it back. Otherwise it's cash, on top of the bank.
 *  - A bill you pay in cash (recurringItem.payWith 'cash') takes what its pocket didn't cover from
 *    the loose cash. That is read from the payment too (transaction.fromCash).
 *  - Moving money into a pocket isn't spending: nothing is logged.
 *
 * With a typed "what you have" (settings.onHand: cash + checking) loose cash is already in that
 * number, so the cash entry isn't counted again, and pockets are kept apart from it.
 *
 * The total of everything is moneyTotal in utils/freedom.js.
 */
const num = (v) => parseFloat(v) || 0;
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const CASH_ID = 'cash';
const SAVINGS_TYPES = new Set(['savings', 'cd', 'money market']);

// ── Bank accounts ───────────────────────────────────────────────────────────────

const holdsMoney = (a) => a.type === 'depository' && (Number.isFinite(a.available) || Number.isFinite(a.balance));
const accountsOf = (state) => (state?.bankLinks || []).flatMap((l) => (l.accounts || []).map((a) => ({ ...a, lastSync: l.lastSync }))).filter(holdsMoney);
export const accountMoney = (a) => (Number.isFinite(a.available) ? a.available : a.balance);
export const checkingAccounts = (state) => accountsOf(state).filter((a) => !SAVINGS_TYPES.has(a.subtype));
export const savingsAccounts = (state) => accountsOf(state).filter((a) => SAVINGS_TYPES.has(a.subtype));

/** Did you type what you have (cash + checking), instead of using the bank's number? */
export const typedOnHand = (state) => {
  const t = state?.settings?.onHand;
  return Boolean(t && Number.isFinite(Number(t.amount)) && t.at);
};

/** Where Safe to spend starts from: 'typed', 'bank' or null (nothing known). */
export const haveSource = (state) => (typedOnHand(state) ? 'typed' : checkingAccounts(state).length ? 'bank' : null);

// ── Pockets ─────────────────────────────────────────────────────────────────────

/** Paid from an account or a card, so cash in a pocket didn't pay it. */
const paidByBank = (t) => t.source === 'bank' || t.source === 'wallet' || t.source === 'email' || t.importedFrom === 'csv'
  || (Boolean(t.mcpKey) && t.paymentMethod !== 'cash') || ['card', 'bank_transfer'].includes(t.paymentMethod);

/** How much of a payment came out of its pocket. */
function partFrom(t, pocket) {
  if (!pocket || t?.type !== 'expense' || !(num(t.fromPocket) > 0)) return 0;
  // A cash payment that turned out to be a bank payment: the cash is still there.
  if (!pocket.inBank && paidByBank(t)) return 0;
  return Math.min(num(t.fromPocket), num(t.amount));
}

/** (transaction) => what a pocket paid of it. */
export function pocketPart(state) {
  const by = new Map((state?.pockets || []).map((p) => [p.id, p]));
  return (t) => (t?.pocketId ? partFrom(t, by.get(t.pocketId)) : 0);
}

function usedBy(state) {
  const part = pocketPart(state);
  const used = new Map();
  for (const t of state?.transactions || []) {
    const n = part(t);
    if (n > 0) used.set(t.pocketId, (used.get(t.pocketId) || 0) + n);
  }
  return used;
}

/**
 * Every pocket with what's in it now and the bill it pays. `held`: the money is inside the bank
 * balance the app counts, so it must be held back instead of added.
 */
export function pocketList(state) {
  const pockets = (state?.pockets || []).filter((p) => p && p.kind !== 'cash');
  if (!pockets.length) return [];
  const used = usedBy(state);
  const fromBank = haveSource(state) === 'bank';
  return pockets.map((p) => ({
    ...p,
    balance: cents(Math.max(0, num(p.put) - (used.get(p.id) || 0))),
    held: Boolean(p.inBank) && fromBank,
    bill: (p.billId && (state.recurringItems || []).find((r) => r.id === p.billId && r.type !== 'income')) || null,
  }));
}

/** Loose cash that cash bills used. A payment the bank turns out to have made used none. */
const cashUsed = (state) => (state?.transactions || []).reduce(
  (s, t) => (t.fromCash > 0 && t.type === 'expense' && !paidByBank(t) ? s + Math.min(num(t.fromCash), num(t.amount)) : s), 0);

/** The loose cash entry: { amount, at }, or null when you never said. */
export function cashOf(state) {
  const c = (state?.pockets || []).find((p) => p?.kind === 'cash');
  return c ? { amount: cents(Math.max(0, num(c.put) - cashUsed(state))), at: c.at || null } : null;
}

// ── How a bill is paid ──────────────────────────────────────────────────────────

export const PAY_WITH = [
  { id: 'cash', icon: '💵', label: 'Cash' },
  { id: 'card', icon: '💳', label: 'Card or bank' },
];

/** 'cash' or 'card': what you picked on the bill, else cash when a cash pocket pays it. */
export function payWithOf(state, item) {
  if (item?.payWith === 'cash' || item?.payWith === 'card') return item.payWith;
  return (state?.pockets || []).some((p) => p?.billId && p.billId === item?.id && !p.inBank) ? 'cash' : 'card';
}

/**
 * Cash bills due by `until` against the cash you hold: loose cash plus those bills' own cash
 * pockets. Null when no bill is paid in cash. `have` is null when you never said how much cash
 * you hold.
 */
export function cashNeeded(state, until) {
  const bills = (state?.recurringItems || []).filter((r) => r.type !== 'income' && r.isActive !== false && payWithOf(state, r) === 'cash');
  if (!bills.length) return null;
  const due = bills.filter((b) => b.nextDate && b.nextDate <= until);
  const ids = new Set(due.map((b) => b.id));
  const kept = pocketList(state).filter((p) => p.bill && ids.has(p.billId) && !p.inBank);
  const cash = cashOf(state);
  return {
    bills: due,
    need: cents(due.reduce((s, b) => s + num(b.amount), 0)),
    have: cash || kept.length ? cents((cash?.amount || 0) + kept.reduce((s, p) => s + p.balance, 0)) : null,
  };
}

/** Bills with what their pocket already covers: `fromPocket`, soonest due first. */
export function coverBills(state, bills) {
  const left = new Map(pocketList(state).filter((p) => p.bill && p.balance > 0).map((p) => [p.billId, p]));
  if (!left.size) return bills;
  const room = new Map([...left].map(([id, p]) => [id, p.balance]));
  return bills.map((b) => {
    const take = cents(Math.min(room.get(b.recurringId) || 0, b.amount));
    if (!(take > 0)) return b;
    room.set(b.recurringId, cents(room.get(b.recurringId) - take));
    const p = left.get(b.recurringId);
    return { ...b, fromPocket: take, pocketName: p.name, pocketHeld: p.held };
  });
}

// ── Changes ─────────────────────────────────────────────────────────────────────

const patch = (state, id, fn) => ({ ...state, pockets: (state.pockets || []).map((p) => (p.id === id ? fn(p) : p)) });
const addTo = (state, id, delta) => patch(state, id, (p) => ({ ...p, put: cents(Math.max(id === CASH_ID ? cashUsed(state) : 0, num(p.put) + delta)) }));

/** Moves money in (+) or out (-) of what you have to spend: the typed amount, else your cash. */
function moveHave(state, delta, today) {
  if (!delta) return state;
  if (typedOnHand(state)) {
    const h = state.settings.onHand;
    return { ...state, settings: { ...state.settings, onHand: { ...h, moved: cents(num(h.moved) + delta) } } };
  }
  const cash = cashOf(state);
  if (cash) return addTo(state, CASH_ID, delta);
  return delta > 0 ? setCash(state, delta, today) : state;
}

function setCash(state, amount, today) {
  const entry = { id: CASH_ID, kind: 'cash', name: 'Cash', put: cents(Math.max(0, num(amount)) + cashUsed(state)), at: today };
  return { ...state, pockets: [...(state.pockets || []).filter((p) => p.kind !== 'cash'), entry] };
}

/** One pocket a bill: linking it here takes it off any other. */
const onlyFor = (state, id, billId) => (billId
  ? { ...state, pockets: (state.pockets || []).map((p) => (p.id !== id && p.billId === billId ? { ...p, billId: '' } : p)) }
  : state);

/** The pocket actions of the reducer; null when it isn't one. */
export function pocketReducer(state, action, { newId, today }) {
  const pockets = state.pockets || [];
  switch (action.type) {
    case 'SET_CASH':
      return Number.isFinite(Number(action.amount)) ? setCash(state, action.amount, today) : state;

    // `fromHave`: the money was in what you have (it moves), otherwise it wasn't counted yet.
    case 'ADD_POCKET': {
      const { name, icon, billId, inBank } = action.payload || {};
      if (!String(name || '').trim()) return state;
      const id = newId();
      const next = onlyFor({ ...state, pockets: [...pockets, { id, name: String(name).trim(), icon: icon || '💵', billId: billId || '', inBank: Boolean(inBank), put: 0, createdAt: today }] }, id, billId);
      return num(action.amount) > 0 ? pocketReducer(next, { type: 'MOVE_POCKET', id, amount: action.amount, withHave: action.fromHave }, { newId, today }) : next;
    }
    case 'UPDATE_POCKET': {
      const p = pocketList(state).find((x) => x.id === action.id);
      if (!p) return state;
      const { name, icon, billId, inBank } = action.changes || {};
      const next = patch(state, p.id, (x) => ({
        ...x,
        ...(String(name || '').trim() ? { name: String(name).trim() } : {}),
        ...(icon ? { icon } : {}),
        ...(billId !== undefined ? { billId } : {}),
        ...(inBank !== undefined ? { inBank: Boolean(inBank) } : {}),
      }));
      // Counted it again: only this pocket changes, nothing moves elsewhere.
      const fixed = action.balance != null && num(action.balance) >= 0 ? addTo(next, p.id, num(action.balance) - p.balance) : next;
      return onlyFor(fixed, p.id, billId);
    }
    case 'MOVE_POCKET': {
      const p = pocketList(state).find((x) => x.id === action.id);
      const amount = cents(action.amount);
      if (!p || !amount) return state;
      const delta = Math.max(amount, -p.balance);
      const moved = addTo(state, p.id, delta);
      // Money kept in the bank doesn't move when you earmark it.
      return action.withHave && !p.held ? moveHave(moved, -delta, today) : moved;
    }
    // Deleting the label doesn't lose the money: it goes back to what you have.
    case 'DELETE_POCKET': {
      const p = pocketList(state).find((x) => x.id === action.id);
      if (!p) return state;
      const next = p.held ? state : moveHave(state, p.balance, today);
      return { ...next, pockets: next.pockets.filter((x) => x.id !== p.id) };
    }
    // "It wasn't paid from the pocket": the money is back in it.
    case 'POCKET_NOT_USED':
      return { ...state, transactions: state.transactions.map((t) => (t.id === action.txnId && t.pocketId ? { ...t, fromPocket: 0 } : t)) };
    default:
      return null;
  }
}

// Copies, restores and history: payments in them aren't happening now.
const NOT_PAYING = new Set(['HYDRATE', 'MERGE_REMOTE', 'REPLACE_ALL', 'RESTORE_SLICES', 'IMPORT_TRANSACTIONS', 'SETTLE_MISSED_BILL', 'RESET']);

/**
 * A payment for a bill with a pocket, or one you pay in cash, just came in (ticked, typed, or
 * matched to the bill): it takes what it can from the pocket, then from your loose cash if it's a
 * cash bill. Bank and card payments leave cash alone. Each payment is only ever looked at once,
 * when it first belongs to the bill.
 */
export function drawFromPockets(prev, next, action) {
  if (NOT_PAYING.has(action?.type) || next.transactions === prev.transactions) return next;
  const byBill = new Map(pocketList(next).filter((p) => p.bill).map((p) => [p.billId, { ...p }]));
  const cashBills = new Set((next.recurringItems || []).filter((r) => r.type !== 'income' && payWithOf(next, r) === 'cash').map((r) => r.id));
  if (!byBill.size && !cashBills.size) return next;
  let cash = cashOf(next)?.amount || 0;
  const before = new Map((prev.transactions || []).map((t) => [t.id, t]));
  let changed = false;
  const transactions = next.transactions.map((t) => {
    if (t.type !== 'expense' || !t.recurringId) return t;
    const old = before.get(t.id);
    const isNew = !old || old.recurringId !== t.recurringId;
    const byBank = paidByBank(t);
    let out = t;
    const pocket = t.pocketId ? null : byBill.get(t.recurringId);
    if (pocket && (pocket.inBank || !byBank) && (isNew || old.pocketId)) {
      const take = cents(Math.min(pocket.balance, num(t.amount)));
      if (take > 0) {
        pocket.balance = cents(pocket.balance - take);
        out = { ...out, pocketId: pocket.id, fromPocket: take };
      }
    }
    if (cash > 0 && t.fromCash === undefined && cashBills.has(t.recurringId) && !byBank && (isNew || old.fromCash !== undefined)) {
      const take = cents(Math.min(cash, num(t.amount) - num(out.fromPocket)));
      if (take > 0) {
        cash = cents(cash - take);
        out = { ...out, fromCash: take };
      }
    }
    if (out !== t) changed = true;
    return out;
  });
  return changed ? { ...next, transactions } : next;
}

/** An edited payment: a new amount or bill is taken from the pocket and your cash again. */
export function redraw(old, payload) {
  const sameBill = (payload.recurringId || '') === (old.recurringId || '');
  if (num(old.amount) === num(payload.amount) && sameBill) return payload;
  const { fromCash, ...rest } = payload; // eslint-disable-line no-unused-vars
  // You said it wasn't paid from the pocket: a new amount doesn't change that.
  if (!payload.pocketId || (!(num(old.fromPocket) > 0) && sameBill)) return rest;
  const { pocketId, fromPocket, ...plain } = rest; // eslint-disable-line no-unused-vars
  return plain;
}

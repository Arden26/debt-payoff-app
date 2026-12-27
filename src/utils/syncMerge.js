/**
 * Combining two devices' changes, so one device never wipes out what another saved.
 *
 * Each device remembers the last copy it knows the cloud had (the "base"). When it finds the
 * cloud has moved on since then, it works out what it changed itself (local vs base) and what the
 * other device changed (cloud vs base), and keeps both:
 *
 *  - Lists (transactions, debts, goals…) are merged item by item, by id. Something added on either
 *    side is kept. Something deleted on one side is deleted, unless the other side edited it.
 *  - Within one item, each field keeps whichever side changed it. When both changed the same
 *    field, this device's edit wins, except for running totals (a debt's balance, a goal's saved
 *    amount): both changes are added up, so two payments made on two devices both come off.
 *  - Settings merge key by key the same way. Lists of remembered choices (kept duplicates,
 *    skipped deposits) are combined.
 *  - The same bank transaction synced on both devices is kept once.
 *
 * Pure functions, no network. With no base (data from before this existed), nothing can be told
 * apart as deleted, so everything from both sides is kept.
 */
import { reversePayment } from './debtLink.js';

/** Lists in the saved data, and the field that identifies an item in each. */
export const LIST_KEYS = {
  transactions: 'id',
  recurringItems: 'id',
  savingsGoals: 'id',
  plannedExpenses: 'id',
  debts: 'id',
  bankInbox: 'id',
  bankLinks: 'itemId',
  budgetCategories: 'name',
  debtHistory: 'month',
  friendDebts: 'id',
  expectedIncome: 'id',
  deletedTransactions: 'id',
  billAsides: 'id',
  pockets: 'id',
};

// Lists where new items go at the top (the rest add to the end).
const NEWEST_FIRST = new Set(['transactions', 'recurringItems', 'savingsGoals', 'plannedExpenses', 'bankInbox', 'friendDebts', 'expectedIncome', 'deletedTransactions']);

// Running totals: when both sides moved one, both moves count.
const ADDITIVE = { debts: ['balance'], savingsGoals: ['currentAmount'], plannedExpenses: ['saved'], friendDebts: ['balance'], pockets: ['put'] };

const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Deep equality for plain JSON data. */
export function same(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}

/** Field by field: take the side that changed; both changed → local, or added up for totals. */
function mergeItem(base, local, remote, additive = [], { absolute = false } = {}) {
  if (!base) return { ...remote, ...local };
  const out = {};
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  for (const k of keys) {
    const b = base[k];
    const l = local[k];
    const r = remote[k];
    const lChanged = !same(l, b);
    const rChanged = !same(r, b);
    let v;
    if (!lChanged) v = r;
    else if (!rChanged) v = l;
    // Two payments of the same size on two devices are still two payments, so totals add up
    // even when both sides ended on the same number.
    else if (additive.includes(k) && !absolute && Number.isFinite(Number(b))) {
      v = Math.max(0, toCents(Number(r) + (Number(l) - Number(b))));
    } else v = l;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** True when `list` keeps the ids it shares with `ref` in the same order. */
function sameOrder(list, ref, key) {
  const shared = new Set(list.map((x) => x[key]).filter((id) => ref.some((y) => y[key] === id)));
  const a = list.map((x) => x[key]).filter((id) => shared.has(id));
  const b = ref.map((x) => x[key]).filter((id) => shared.has(id));
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** Item-by-item merge of one list. */
export function mergeList(name, base, local, remote) {
  const key = LIST_KEYS[name] || 'id';
  const arr = (x) => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : []);
  const B = arr(base);
  const L = arr(local);
  const R = arr(remote);
  const byKey = (xs) => new Map(xs.map((x) => [x[key], x]));
  const bm = byKey(B);
  const lm = byKey(L);
  const rm = byKey(R);
  const hasBase = Array.isArray(base);
  const additive = ADDITIVE[name] || [];

  const pick = (id) => {
    const b = bm.get(id);
    const l = lm.get(id);
    const r = rm.get(id);
    if (l && r) {
      // A balance that comes from the bank or a Klarna plan is a reading, not a running total.
      const absolute = name === 'debts' && Boolean(l.bankAccountId || r.bankAccountId || l.klarnaKey || r.klarnaKey);
      return mergeItem(hasBase ? b : null, l, r, additive, { absolute });
    }
    if (!hasBase) return l || r;
    if (l && !r) {
      // Deleted on the other device. Keep it only if it's new here or edited here since.
      if (!b) return l;
      return same(l, b) ? null : l;
    }
    if (r && !l) {
      if (!b) return r;
      return same(r, b) ? null : r;
    }
    return null;
  };

  // Order: the other device's, unless only this device reordered (e.g. moved a debt up).
  const useLocalOrder = hasBase && sameOrder(R, B, key) && !sameOrder(L, B, key);
  const primary = useLocalOrder ? L : R;
  const secondary = useLocalOrder ? R : L;
  const primaryIds = new Set(primary.map((x) => x[key]));
  const extra = secondary.filter((x) => !primaryIds.has(x[key])).map((x) => x[key]);
  const ids = NEWEST_FIRST.has(name)
    ? [...extra, ...primary.map((x) => x[key])]
    : [...primary.map((x) => x[key]), ...extra];

  const out = [];
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const item = pick(id);
    if (item) out.push(item);
  }
  return out;
}

/** Remembered-choice lists inside settings: combine them, newest first, no repeats. */
function unionList(local, remote) {
  const out = [];
  const seen = new Set();
  for (const x of [...(local || []), ...(remote || [])]) {
    const k = typeof x === 'object' ? JSON.stringify(x) : x;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

function mergeSettings(base, local, remote) {
  const b = base || {};
  const l = local || {};
  const r = remote || {};
  const out = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])) {
    if (Array.isArray(l[k]) && Array.isArray(r[k]) && !same(l[k], r[k])) {
      out[k] = unionList(l[k], r[k]);
      continue;
    }
    // Each day's saved spending limit is its own record: keep both devices' days.
    if (k === 'dayLimits') {
      out[k] = { ...r[k], ...l[k] };
      continue;
    }
    const lChanged = !same(l[k], b[k]);
    const v = base ? (lChanged ? l[k] : r[k]) : (k in l ? l[k] : r[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * The same bank transaction synced on both devices gets a different app id on each. Keep one
 * copy (the first, which is the other device's when it came first), and give back what a dropped
 * copy took off a debt.
 */
function dedupeBank(state) {
  const seen = new Set();
  // An Apple Pay tap added on two devices: keep one, the bank-matched copy if there is one.
  const tapOnBank = new Set(state.transactions.filter((t) => t.walletTapId && t.bankTxnId).map((t) => t.walletTapId));
  const tapSeen = new Set();
  let debts = state.debts;
  const transactions = [];
  for (const t of state.transactions) {
    if (t.walletTapId && !t.bankTxnId) {
      if (tapOnBank.has(t.walletTapId) || tapSeen.has(t.walletTapId)) continue;
      tapSeen.add(t.walletTapId);
    }
    if (t.bankTxnId) {
      if (seen.has(t.bankTxnId)) {
        if (t.debtApplied > 0) debts = reversePayment(debts, t);
        continue;
      }
      seen.add(t.bankTxnId);
    }
    transactions.push(t);
  }
  const inboxSeen = new Set(transactions.map((t) => t.bankTxnId).filter(Boolean));
  const bankInbox = (state.bankInbox || []).filter((t) => {
    if (!t.bankTxnId) return true;
    if (inboxSeen.has(t.bankTxnId)) return false;
    inboxSeen.add(t.bankTxnId);
    return true;
  });
  return { ...state, debts, transactions, bankInbox };
}

/**
 * Merge this device's copy (`local`) with the cloud's (`remote`), given the last cloud copy this
 * device knew (`base`, or null). Returns the merged data, without an updatedAt.
 */
export function mergeStates(base, local, remote) {
  if (!remote) return local;
  if (!local) return remote;
  const out = {};
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(local), ...Object.keys(remote)]);
  keys.delete('updatedAt');
  for (const k of keys) {
    if (k in LIST_KEYS) {
      out[k] = mergeList(k, base ? base[k] : null, local[k], remote[k]);
    } else if (k === 'settings') {
      out[k] = mergeSettings(base?.settings, local.settings, remote.settings);
    } else {
      const lChanged = base ? !same(local[k], base[k]) : k in local;
      const v = lChanged ? local[k] : remote[k];
      if (v !== undefined) out[k] = v;
    }
  }
  return dedupeBank(out);
}

/**
 * Combining two whole accounts into one (Settings → Trailhead, server/accountMerge.js).
 *
 * Not the same job as syncMerge.js, which joins two copies of ONE account. Here the ids differ,
 * so the same card or paycheck typed into both accounts has to be recognised by what it says.
 *
 *  - Everything from both accounts is kept, except what's the same thing twice. Only things from
 *    different accounts are ever compared: two equal payments inside one account are both real.
 *  - `certain` matches (the same bank transaction, the same connected card) join silently. Every
 *    other match is listed for the person, with `combine` as the starting choice: true when all
 *    the details agree, false when only some do.
 *  - One item matches at most one other, so three coffees and one coffee stay three.
 *  - Where a pair is joined, the kept account's version wins and only its gaps are filled in.
 *  - The kept account's settings win. The closing account's bank connections don't move (their
 *    keys belong to that account), so they're reported in `banks` to connect again.
 *
 * Pure and repeatable: joining the result with the same account again changes nothing.
 */

const cents = (n) => Math.round((Number(n) || 0) * 100);
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const list = (x) => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : []);
const both = (a, b, k) => Boolean(a[k]) && a[k] === b[k];
const sameText = (a, b, k) => Boolean(norm(a[k])) && norm(a[k]) === norm(b[k]);
const sameMoney = (a, b, k) => cents(a[k]) === cents(b[k]);

/** 'certain' | 'likely' | 'maybe' | null for each kind of item: `a` kept account, `b` the other. */
const RULES = {
  debts(a, b) {
    if (both(a, b, 'bankAccountId') || both(a, b, 'klarnaKey')) return 'certain';
    if (!sameText(a, b, 'name')) return null;
    return sameMoney(a, b, 'balance') ? 'likely' : 'maybe';
  },
  recurringItems(a, b) {
    if ((a.type || 'expense') !== (b.type || 'expense') || !sameText(a, b, 'name')) return null;
    return sameMoney(a, b, 'amount') && a.frequency === b.frequency ? 'likely' : 'maybe';
  },
  savingsGoals(a, b) {
    if (!sameText(a, b, 'name')) return null;
    return sameMoney(a, b, 'targetAmount') && sameMoney(a, b, 'currentAmount') ? 'likely' : 'maybe';
  },
  plannedExpenses(a, b) {
    if (!sameText(a, b, 'name')) return null;
    return sameMoney(a, b, 'low') && sameMoney(a, b, 'high') && (a.date || '') === (b.date || '') && Boolean(a.doneAt) === Boolean(b.doneAt) ? 'likely' : 'maybe';
  },
  friendDebts(a, b) {
    if (a.direction !== b.direction || !sameText(a, b, 'person') || !sameMoney(a, b, 'amount')) return null;
    return a.date === b.date && sameMoney(a, b, 'balance') ? 'likely' : 'maybe';
  },
  expectedIncome(a, b) {
    if (!sameText(a, b, 'name') || !sameMoney(a, b, 'amount')) return null;
    return (a.date || '') === (b.date || '') ? 'likely' : 'maybe';
  },
  transactions(a, b) {
    if (both(a, b, 'bankTxnId') || both(a, b, 'walletTapId')) return 'certain';
    if (a.type !== b.type || !a.date || a.date !== b.date || !sameMoney(a, b, 'amount')) return null;
    // One bank account never lists a payment twice, so two entries there are two payments.
    if (a.bankTxnId && b.bankTxnId && a.accountId === b.accountId) return null;
    if (sameText(a, b, 'name')) return 'likely';
    return Boolean(a.bankTxnId) !== Boolean(b.bankTxnId) ? 'maybe' : null;
  },
  bankInbox: (a, b) => (both(a, b, 'bankTxnId') ? 'certain' : null),
  deletedTransactions: (a, b) => (both(a, b, 'bankTxnId') ? 'certain' : null),
  pockets(a, b) {
    if (a.kind !== b.kind || !sameText(a, b, 'name')) return null;
    return sameMoney(a, b, 'put') ? 'likely' : 'maybe';
  },
  billAsides: () => null, // compared after the bills they belong to are known
};
const ORDER = ['debts', 'recurringItems', 'savingsGoals', 'plannedExpenses', 'friendDebts', 'expectedIncome', 'pockets', 'transactions', 'bankInbox', 'deletedTransactions', 'billAsides'];
const NEWEST_FIRST = new Set(['transactions', 'bankInbox', 'deletedTransactions']);
const STRENGTHS = ['certain', 'likely', 'maybe'];

/** What makes two items comparable at all, so each item is only checked against a few others. */
const bucketKeys = (name, x) => {
  if (name === 'transactions') return [x.bankTxnId && `b${x.bankTxnId}`, x.walletTapId && `w${x.walletTapId}`, `d${x.date}|${x.type}|${cents(x.amount)}`].filter(Boolean);
  if (name === 'bankInbox' || name === 'deletedTransactions') return x.bankTxnId ? [x.bankTxnId] : [];
  if (name === 'debts') return [x.bankAccountId && `b${x.bankAccountId}`, x.klarnaKey && `k${x.klarnaKey}`, `n${norm(x.name)}`].filter(Boolean);
  return [norm(name === 'friendDebts' ? x.person : x.name)];
};

/** The same id in both accounts (one was filled from the other's backup) and still the same thing. */
const sameThing = (name, a, b) => {
  if (name === 'transactions' || name === 'deletedTransactions' || name === 'bankInbox') {
    return a.type === b.type && (sameMoney(a, b, 'amount') || sameText(a, b, 'name'));
  }
  if (name === 'billAsides') return true;
  return sameText(a, b, name === 'friendDebts' ? 'person' : 'name');
};

/** Pairs up the two lists. Returns { pairs: [{ keep, other, strength }], clash: ids to rename }. */
function pairUp(name, A, B) {
  const pairs = [];
  const clash = new Set();
  const usedA = new Set();
  const usedB = new Set();
  const join = (keep, other, strength) => { usedA.add(keep); usedB.add(other); pairs.push({ keep, other, strength }); };
  const byId = new Map(A.map((a) => [a.id, a]));
  for (const b of B) {
    const a = byId.get(b.id);
    if (!a || usedA.has(a)) continue;
    if (sameThing(name, a, b)) join(a, b, 'certain');
    else clash.add(b.id);
  }
  const buckets = new Map();
  for (const a of A) for (const k of bucketKeys(name, a)) (buckets.get(k) || buckets.set(k, []).get(k)).push(a);
  for (const strength of STRENGTHS) {
    for (const b of B) {
      if (usedB.has(b)) continue;
      const near = bucketKeys(name, b).flatMap((k) => buckets.get(k) || []);
      const a = near.find((x) => !usedA.has(x) && RULES[name](x, b) === strength);
      if (a) join(a, b, strength);
    }
  }
  return { pairs, clash };
}

/** Points every reference inside an item (debtId, debtIds, billId, sameAsIncomeId…) at the new ids. */
function remap(value, ids, key = '') {
  if (typeof value === 'string') return /(^id|Id|Ids)$/.test(key) ? ids.get(value) ?? value : value;
  if (Array.isArray(value)) {
    const out = value.map((v) => remap(v, ids, key));
    return /Ids$/.test(key) ? [...new Set(out)] : out;
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v, ids, k)]));
  return value;
}

/** The kept item with its empty fields filled in from its twin. */
function fill(name, keep, other, debtMoved) {
  const out = { ...keep };
  for (const [k, v] of Object.entries(other)) if (out[k] === undefined || out[k] === null || out[k] === '') out[k] = v;
  if (name === 'transactions' && !keep.debtApplied && other.debtApplied) {
    // What a payment took off a debt only means something for the debt it was taken off.
    if (keep.debtId || !debtMoved(other)) delete out.debtApplied;
  }
  if (name === 'debts' && !keep.bankAccountId) delete out.bankAccountId;
  return out;
}

const LABELS = {
  transactions: (x) => ({ label: x.name || 'Transaction', amount: Number(x.amount) || 0, date: x.date || '' }),
  debts: (x) => ({ label: x.name, amount: Number(x.balance) || 0, date: '' }),
  recurringItems: (x) => ({ label: x.name, amount: Number(x.amount) || 0, date: '' }),
  savingsGoals: (x) => ({ label: x.name, amount: Number(x.currentAmount) || 0, date: '' }),
  plannedExpenses: (x) => ({ label: x.name, amount: Number(x.high ?? x.low) || 0, date: x.date || '' }),
  friendDebts: (x) => ({ label: x.person, amount: Number(x.balance) || 0, date: x.date || '' }),
  expectedIncome: (x) => ({ label: x.name, amount: Number(x.amount) || 0, date: x.date || '' }),
  pockets: (x) => ({ label: x.name, amount: Number(x.put) || 0, date: '' }),
};

const union = (a, b) => {
  const seen = new Set();
  return [...list0(a), ...list0(b)].filter((x) => { const k = JSON.stringify(x); return !seen.has(k) && seen.add(k); });
};
const list0 = (x) => (Array.isArray(x) ? x : []);

/** The kept account's settings, plus remembered answers from both and money facts it didn't have. */
function mergeSettings(keep = {}, other = {}) {
  const out = { ...keep };
  for (const k of ['ignoredBankTxns', 'keptDuplicates', 'dismissedRecurring', 'dismissedKlarna']) {
    if (Array.isArray(other[k])) out[k] = union(keep[k], other[k]);
  }
  for (const k of ['onHand', 'essentialsPerDay']) if (out[k] == null && other[k] != null) out[k] = other[k];
  return out;
}

/** What an account holds, for choosing between two. */
export function countItems(data) {
  const d = data || {};
  return {
    transactions: list(d.transactions).length,
    debts: list(d.debts).length,
    bills: list(d.recurringItems).length,
    goals: list(d.savingsGoals).length,
    owed: list(d.debts).reduce((s, x) => s + cents(x.balance), 0) / 100,
  };
}

/**
 * @param {object | null} keepData  the account that stays
 * @param {object | null} otherData the account that closes
 * @param {Record<string, boolean>} [choices] match key → join them (true) or keep both (false)
 * @returns {{ data: object, matches: object[], joined: number, banks: string[], before: object, after: object }}
 */
export function mergeAccounts(keepData, otherData, choices = {}) {
  const keep = keepData || {};
  const other = otherData || {};
  const ids = new Map(); // the closing account's id → the id it has afterwards
  const matches = [];
  const plan = {};
  let joined = 0;

  for (const name of ORDER) {
    const A = list(keep[name]);
    const B = list(other[name]);
    const { pairs, clash } = pairUp(name, A, B);
    const twin = new Map(); // closing item → kept item, for the pairs being joined
    for (const { keep: a, other: b, strength } of pairs) {
      const key = `${name}:${b.id}`;
      const combine = strength === 'certain' ? true : typeof choices[key] === 'boolean' ? choices[key] : strength === 'likely';
      if (strength !== 'certain') {
        matches.push({ key, list: name, strength, combine, keep: LABELS[name](a), other: LABELS[name](b) });
      }
      if (!combine) continue;
      twin.set(b, a);
      joined += 1;
      if (b.id !== a.id) ids.set(b.id, a.id);
    }
    for (const b of B) if (clash.has(b.id) && !twin.has(b)) ids.set(b.id, `${b.id}-2`);
    plan[name] = { A, B, twin };
  }

  const stayingDebts = new Set(plan.debts.B.filter((d) => !plan.debts.twin.has(d)).map((d) => d.id));
  const debtMoved = (t) => stayingDebts.has(t.debtId);
  // A joined pocket keeps the kept account's money, so the other's payments never came out of it.
  const joinedPockets = new Set([...plan.pockets.twin.keys()].map((p) => p.id));
  const unpocket = (t) => (joinedPockets.has(t.pocketId) ? { ...t, fromPocket: 0 } : t);
  const data = { ...other, ...keep };
  for (const name of ORDER) {
    const { A, B, twin } = plan[name];
    const fills = new Map([...twin].map(([b, a]) => [a, b]));
    const mine = A.map((a) => {
      const b = fills.get(a);
      if (!b) return a;
      const moved = debtMoved(b);
      return fill(name, a, remap(name === 'transactions' ? unpocket(b) : b, ids), () => moved);
    });
    let theirs = B.filter((b) => !twin.has(b)).map((b) => {
      const x = remap(name === 'transactions' ? unpocket(b) : b, ids);
      // A payment on a debt that's now the kept account's was never taken off that balance.
      if (name === 'transactions' && x.debtApplied && !debtMoved(b)) delete x.debtApplied;
      if (name === 'debts' && x.bankAccountId) delete x.bankAccountId; // its bank connection stays behind
      return x;
    });
    if (name === 'billAsides') {
      const sig = (x) => `${x.billId}|${x.due}|${cents(x.amount)}|${x.date}`;
      const seen = new Set(A.map(sig));
      theirs = theirs.filter((x) => !seen.has(sig(x)));
    }
    data[name] = NEWEST_FIRST.has(name) ? [...mine, ...theirs].sort(byDateDesc(name)) : [...mine, ...theirs];
  }
  const inActivity = new Set(data.transactions.map((t) => t.bankTxnId).filter(Boolean));
  data.bankInbox = data.bankInbox.filter((t) => !t.bankTxnId || !inActivity.has(t.bankTxnId));

  // Budget categories are matched by name; a limit only one account set is kept.
  const cats = new Map(list(other.budgetCategories).map((c) => [norm(c.name), c]));
  const mineCats = list(keep.budgetCategories).map((c) => {
    const o = cats.get(norm(c.name));
    cats.delete(norm(c.name));
    return o && !(Number(c.limit) > 0) && Number(o.limit) > 0 ? { ...c, limit: o.limit } : c;
  });
  data.budgetCategories = [...mineCats, ...cats.values()];

  // Each month's debt total covers both accounts' debts.
  const months = new Map(list(other.debtHistory).map((h) => [h.month, { ...h, byDebt: Object.fromEntries(Object.entries(h.byDebt || {}).map(([id, v]) => [ids.get(id) ?? id, v])) }]));
  for (const h of list(keep.debtHistory)) {
    const o = months.get(h.month);
    if (!o) { months.set(h.month, h); continue; }
    const byDebt = { ...o.byDebt, ...(h.byDebt || {}) };
    months.set(h.month, { ...h, at: h.at > o.at ? h.at : o.at, byDebt, total: Object.values(byDebt).reduce((s, v) => s + cents(v), 0) / 100 });
  }
  data.debtHistory = [...months.values()].sort((a, b) => (a.month < b.month ? -1 : 1));

  data.bankLinks = list(keep.bankLinks);
  const connected = new Set(data.bankLinks.map((l) => norm(l.institution)));
  const banks = [...new Set(list(other.bankLinks).map((l) => l.institution || 'Bank'))].filter((n) => !connected.has(norm(n)));
  data.settings = keepData ? mergeSettings(keep.settings, other.settings) : { ...(other.settings || {}) };
  data.aiCoach = null; // advice about one account's numbers
  delete data.updatedAt;

  return { data, matches, joined, banks, before: { keep: countItems(keep), other: countItems(other) }, after: countItems(data) };
}

const byDateDesc = (name) => (a, b) => {
  const k = name === 'deletedTransactions' ? 'deletedAt' : 'date';
  const x = String(a[k] ?? '');
  const y = String(b[k] ?? '');
  return x === y ? 0 : x < y ? 1 : -1;
};

/**
 * Keeping the data tidy: spotting transactions that were recorded twice, and merging them.
 * Nothing is removed automatically, because two identical coffees on the same day are real.
 * The person sees each group and chooses "remove the extra" or "keep both".
 */
import { normalizeMerchant } from './insights.js';

const cents = (n) => Math.round((Number(n) || 0) * 100);
const day = (iso) => Math.floor(Date.parse(iso) / 86400000);
const simpleName = (n) => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim();
// Entries the app writes itself when you tick something off; the bank later shows the same payment.
const APP_MADE = /^(debt payment|savings):\s*/i;

function namesAgree(a, b) {
  const x = normalizeMerchant(String(a).replace(APP_MADE, ''));
  const y = normalizeMerchant(String(b).replace(APP_MADE, ''));
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const words = new Set(x.split(' ').filter((w) => w.length >= 4));
  return y.split(' ').some((w) => words.has(w));
}

// The bank names the company ("GEICO"); you type what it's for ("Car insurance").
const INSURERS = /\b(geico|progressive|state farm|allstate|usaa|farmers|liberty mutual|nationwide|travelers|lemonade)\b/i;
const insurerMatch = (bankName, handName) => INSURERS.test(bankName || '') && /\binsurance\b/i.test(handName || '');

/** The one to keep: linked to the bank, then the one with notes, then the first entered. */
function pickKeeper(items) {
  return [...items].sort((a, b) =>
    (b.bankTxnId ? 1 : 0) - (a.bankTxnId ? 1 : 0)
    || (b.notes ? 1 : 0) - (a.notes ? 1 : 0))[0];
}

/**
 * Groups of transactions that look like the same thing recorded more than once.
 * - kind 'exact': same type, amount, day and name.
 * - kind 'bank':  something you entered by hand, and the bank's copy of it a day or two apart.
 * - kind 'likely': the same, but the amounts differ a little (a fee, a rounded figure).
 * `kept` lists group keys the person said are fine.
 */
export function findDuplicates(transactions, kept = []) {
  const keptSet = new Set(kept);
  const groups = [];
  const used = new Set();

  const exact = new Map();
  for (const t of transactions) {
    const key = `${t.type}|${cents(t.amount)}|${t.date}|${simpleName(t.name)}`;
    const list = exact.get(key) || [];
    list.push(t);
    exact.set(key, list);
  }
  for (const items of exact.values()) {
    if (items.length < 2) continue;
    const key = `dup:${items.map((t) => t.id).sort().join('+')}`;
    items.forEach((t) => used.add(t.id));
    if (!keptSet.has(key)) groups.push({ key, kind: 'exact', items, keepId: pickKeeper(items).id });
  }

  const bank = transactions.filter((t) => t.source === 'bank' && !used.has(t.id));
  const manual = transactions.filter((t) => t.source !== 'bank' && !t.bankTxnId && !used.has(t.id));
  for (const m of manual) {
    const match = bank.find((b) => !used.has(b.id) && b.type === m.type && cents(b.amount) === cents(m.amount)
      && Math.abs(day(b.date) - day(m.date)) <= 2 && namesAgree(b.name, m.name));
    if (!match) continue;
    used.add(match.id);
    used.add(m.id);
    const key = `dup:${[m.id, match.id].sort().join('+')}`;
    if (!keptSet.has(key)) groups.push({ key, kind: 'bank', items: [m, match], keepId: match.id });
  }

  // Close but not exact: within 10%, three days, and clearly the same payee.
  for (const m of manual) {
    if (used.has(m.id) || cents(m.amount) < 2000) continue;
    const match = bank.find((b) => !used.has(b.id) && b.type === m.type
      && Math.abs(cents(b.amount) - cents(m.amount)) <= cents(m.amount) / 10
      && Math.abs(day(b.date) - day(m.date)) <= 3 && (namesAgree(b.name, m.name) || insurerMatch(b.name, m.name)));
    if (!match) continue;
    used.add(match.id);
    used.add(m.id);
    const key = `dup:${[m.id, match.id].sort().join('+')}`;
    if (!keptSet.has(key)) groups.push({ key, kind: 'likely', items: [m, match], keepId: match.id });
  }

  return groups.sort((a, b) => String(b.items[0].date).localeCompare(String(a.items[0].date)));
}

/**
 * Merge a duplicate group into one transaction. The kept one gets the bank link (if any),
 * your own name, category and notes from a hand-entered copy, and the others are removed.
 */
export function mergeDuplicate(transactions, group) {
  const ids = new Set(group.items.map((t) => t.id));
  const current = transactions.filter((t) => ids.has(t.id));
  if (current.length < 2) return transactions;
  const keeper = current.find((t) => t.id === group.keepId) || current[0];
  const bankCopy = current.find((t) => t.bankTxnId);
  const handCopy = current.find((t) => t.source !== 'bank');
  const notes = [...new Set(current.map((t) => (t.notes || '').trim()).filter(Boolean))].join(' · ');

  const merged = {
    ...keeper,
    ...(handCopy && bankCopy && handCopy !== bankCopy
      ? { name: handCopy.name, category: handCopy.category, categoryEdited: true }
      : {}),
    ...(bankCopy ? { bankTxnId: bankCopy.bankTxnId, accountId: bankCopy.accountId } : {}),
    notes,
  };
  return transactions.filter((t) => !ids.has(t.id) || t.id === keeper.id).map((t) => (t.id === keeper.id ? merged : t));
}

/** Money coming in from the bank, waiting for the person to say whether it's income. */
export function isReviewableIncome(t) {
  return t.source === 'bank' && t.type === 'income' && !t.approved && !t.categoryEdited;
}

export const DEPOSIT_SORTS = {
  newest: { label: 'Newest first', cmp: (a, b) => String(b.date).localeCompare(String(a.date)) || b.amount - a.amount },
  oldest: { label: 'Oldest first', cmp: (a, b) => String(a.date).localeCompare(String(b.date)) || b.amount - a.amount },
  largest: { label: 'Largest first', cmp: (a, b) => b.amount - a.amount || String(b.date).localeCompare(String(a.date)) },
  smallest: { label: 'Smallest first', cmp: (a, b) => a.amount - b.amount || String(b.date).localeCompare(String(a.date)) },
};

/** The deposits list as shown: optional amount range (min/max may be '' for "any"), then sorted. */
export function viewDeposits(inbox, { sort = 'newest', min = '', max = '' } = {}) {
  const lo = min === '' || min == null ? -Infinity : Number(min);
  const hi = max === '' || max == null ? Infinity : Number(max);
  return (inbox || [])
    .filter((t) => t.amount >= lo && t.amount <= hi)
    .sort((DEPOSIT_SORTS[sort] || DEPOSIT_SORTS.newest).cmp);
}

/** Deposits dated on or before `date` (YYYY-MM-DD), for "skip everything up to…". */
export function depositsUpTo(inbox, date) {
  return date ? (inbox || []).filter((t) => String(t.date) <= date) : [];
}

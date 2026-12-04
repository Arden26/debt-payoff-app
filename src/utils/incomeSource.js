/**
 * Cash or bank: where each income entry came from, and which ones count as income.
 *
 * Each income entry says how the money came in (`incomeSource: 'cash' | 'bank'`). Bank sync and
 * CSV imports are bank deposits. Settings → Main income (`settings.incomeMode`) decides what counts:
 *
 *  - cash:  only income you logged as cash. Bank deposits are left out (the cash is already logged,
 *           so the deposit is the same money, or a transfer).
 *  - bank:  only bank deposits (synced, imported, or logged as bank).
 *  - mixed: both. A bank deposit that's close to a cash entry in amount and a few days after it is
 *           flagged as "the same money?" and left out until the person says what it is.
 *
 * Nothing is deleted: entries that don't count stay in Activity, marked as not counted, and switching
 * the setting brings them back. Income entered before entries had a source counts in every mode.
 */

export const INCOME_MODES = [
  { id: 'cash', label: 'Cash', hint: 'Only income you log as cash counts. Bank deposits are ignored.' },
  { id: 'bank', label: 'Bank', hint: 'Only deposits to your bank count, from bank sync, a CSV import or logged as bank.' },
  { id: 'mixed', label: 'Both', hint: 'Cash and bank both count. A deposit that looks like cash you already logged is flagged for you to check.' },
];
export const DEFAULT_INCOME_MODE = 'mixed'; // counts everything, the same as before the setting existed

export const SAME_MONEY_DAYS_BEFORE = 1; // a deposit can show a day before the cash date (typos, time zones)
export const SAME_MONEY_DAYS_AFTER = 7;  // cash is usually deposited within a week
const AMOUNT_SLACK = 0.02;               // within 2%…
const AMOUNT_SLACK_MIN = 1;              // …or $1, whichever is more

const DAY = 86400000;
const dayNum = (iso) => Math.floor(Date.parse(iso) / DAY);
const isIncome = (t) => t?.type === 'income' && (t.amount || 0) > 0;

export function incomeMode(settings) {
  const m = settings?.incomeMode;
  return m === 'cash' || m === 'bank' || m === 'mixed' ? m : DEFAULT_INCOME_MODE;
}

/** 'cash', 'bank', or null for hand-entered income from before entries had a source. */
export function incomeSourceOf(t) {
  if (t?.incomeSource === 'cash' || t?.incomeSource === 'bank') return t.incomeSource;
  if (t?.source === 'bank' || t?.importedFrom === 'csv') return 'bank';
  return null;
}

/** The source to preselect when logging new income: the main type, or in "Both" the last one used. */
export function defaultIncomeSource(settings, transactions = []) {
  const mode = incomeMode(settings);
  if (mode !== 'mixed') return mode;
  const last = transactions.find((t) => isIncome(t) && t.source !== 'bank' && t.incomeSource);
  return last?.incomeSource || 'cash';
}

/** Does this entry count under the mode, before any "same money" check? */
function countsInMode(t, mode) {
  const src = incomeSourceOf(t);
  if (src === null) return true;
  if (mode === 'cash') return src === 'cash';
  // A cash entry the bank sync matched to its deposit is a bank deposit too.
  if (mode === 'bank') return src === 'bank' || Boolean(t.bankTxnId);
  return true;
}

/**
 * Bank deposits that look like cash you already logged (only in "Both"). Each pair is
 * `{ bank, cash }`. A deposit you've answered (`sameAsIncomeId` or `notSameIncome`) isn't flagged
 * again. Closest amount wins, then closest date; each cash entry pairs with one deposit at most.
 */
export function findSameMoney(transactions, settings) {
  if (incomeMode(settings) !== 'mixed') return [];
  const all = (transactions || []).filter(isIncome);
  const deposits = all
    .filter((t) => incomeSourceOf(t) === 'bank' && !t.sameAsIncomeId && !t.notSameIncome && t.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const answered = new Set(all.map((t) => t.sameAsIncomeId).filter(Boolean));
  const cash = all.filter((t) => incomeSourceOf(t) !== 'bank' && !t.bankTxnId && t.date && !answered.has(t.id));
  const used = new Set();
  const pairs = [];
  for (const b of deposits) {
    let best = null;
    for (const c of cash) {
      if (used.has(c.id)) continue;
      const days = dayNum(b.date) - dayNum(c.date);
      if (days < -SAME_MONEY_DAYS_BEFORE || days > SAME_MONEY_DAYS_AFTER) continue;
      const diff = Math.abs(b.amount - c.amount);
      if (diff > Math.max(AMOUNT_SLACK_MIN, c.amount * AMOUNT_SLACK)) continue;
      const score = diff * 100 + Math.abs(days);
      if (!best || score < best.score) best = { c, score };
    }
    if (best) {
      used.add(best.c.id);
      pairs.push({ key: `same:${best.c.id}+${b.id}`, bank: b, cash: best.c });
    }
  }
  return pairs.sort((a, b) => String(b.bank.date).localeCompare(String(a.bank.date)));
}

/**
 * Why an income entry does or doesn't count, for the whole app to share.
 * Returns `{ counted, reason }`; reason is one of 'mode', 'same', 'maybe-same' or null.
 * `flagged` is the set of deposit ids from findSameMoney (pass it when checking many entries).
 */
export function incomeStatus(t, settings, flagged) {
  if (!isIncome(t)) return { counted: false, reason: null };
  const mode = incomeMode(settings);
  if (!countsInMode(t, mode)) return { counted: false, reason: 'mode' };
  // "Same money as a cash entry" only matters when cash counts too (in Bank the cash is left out).
  if (mode === 'mixed' && t.sameAsIncomeId && incomeSourceOf(t) === 'bank') return { counted: false, reason: 'same' };
  if (flagged?.has(t.id)) return { counted: false, reason: 'maybe-same' };
  return { counted: true, reason: null };
}

/** The ids of deposits waiting on "the same money?" (left out until answered). */
export function flaggedIds(transactions, settings) {
  return new Set(findSameMoney(transactions, settings).map((p) => p.bank.id));
}

/** Income entries that count under the person's setting. Every income total should use this. */
export function countedIncome(transactions, settings) {
  const flagged = flaggedIds(transactions, settings);
  return (transactions || []).filter((t) => incomeStatus(t, settings, flagged).counted);
}

/** Hand-entered income that doesn't say cash or bank yet (from before the setting existed). */
export function untaggedIncome(transactions) {
  return (transactions || []).filter((t) => isIncome(t) && incomeSourceOf(t) === null);
}

/** Short words for an entry that isn't counted. */
export function notCountedText(reason, settings) {
  if (reason === 'mode') {
    return incomeMode(settings) === 'cash'
      ? 'Not counted: your main income is cash'
      : 'Not counted: your main income is bank deposits';
  }
  if (reason === 'same') return 'Not counted: same money as a cash entry';
  if (reason === 'maybe-same') return 'Not counted yet: might be cash you already logged';
  return '';
}

/**
 * Is the Main income setting leaving out most of the money that came in? In Cash, bank deposits
 * don't count; in Bank, cash doesn't. When that's most of the last `days` of income, every
 * "spent X% of income" figure looks far worse than it is (a month showed 1339%), so the app asks.
 * Returns null when the setting looks right, otherwise { mode, counted, leftOut }.
 */
export function incomeModeCheck(transactions, settings, today = new Date(), days = 35) {
  const mode = incomeMode(settings);
  if (mode === 'mixed') return null;
  const end = today instanceof Date
    ? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    : String(today);
  const start = new Date(dayNum(end) * DAY - (days - 1) * DAY).toISOString().slice(0, 10);
  let counted = 0;
  let leftOut = 0;
  for (const t of transactions || []) {
    if (!isIncome(t) || !t.date || t.date < start || t.date > end) continue;
    const s = incomeStatus(t, settings);
    if (s.counted) counted += t.amount;
    else if (s.reason === 'mode') leftOut += t.amount;
  }
  if (leftOut < 50 || leftOut <= counted) return null;
  return { mode, counted: Math.round(counted * 100) / 100, leftOut: Math.round(leftOut * 100) / 100 };
}

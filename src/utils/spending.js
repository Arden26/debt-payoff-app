/**
 * What "spent" means, in one place: every total, chart, the recap, the assistant and connected
 * apps read it from here.
 *
 * Money moved to your own savings isn't spent (it's still yours), and neither is a payment you
 * said belongs to an earlier time (`pastRecord`, typed in to catch the app up). Debt payments did
 * leave your pocket, so they count, and are shown on their own line too.
 */
import { DEBT_CATEGORY, isDebtPayment } from './debtLink.js';

export const SAVINGS_CATEGORY = 'Savings';

// Plaid's own labels for money moved to your savings or investments.
const SAVINGS_LABEL = /^TRANSFER_OUT_(SAVINGS|INVESTMENT)/;
// The same for banks that send only the description ("Online Banking transfer to SAV 5935").
const OWN_TRANSFER = /keep the change transfer|\btransfer to (my )?(sav(ings)?|chk|checking)\b/i;

const num = (v) => parseFloat(v) || 0;
const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Money that went from one pocket of yours to another. A category you chose yourself wins. */
export function isSavingsMove(t) {
  if (!t || t.type !== 'expense' || t.debtId) return false;
  if (t.category === SAVINGS_CATEGORY) return true;
  if ((t.categoryEdited || t.categoryConfirmed) && t.category !== 'Other') return false;
  return SAVINGS_LABEL.test(t.bank?.bankDetailed || '') || OWN_TRANSFER.test(t.name || '');
}

export const isSpending = (t) => Boolean(t) && t.type === 'expense' && !t.pastRecord && !isSavingsMove(t);

/** The category a payment is shown under: debts and savings moves, however they were filed. */
export function spendCategory(t) {
  if (isDebtPayment(t)) return DEBT_CATEGORY;
  if (isSavingsMove(t)) return SAVINGS_CATEGORY;
  return t.category || 'Other';
}

/** { spent, toDebt (part of spent), saved (not part of spent), past (not part of spent) } */
export function spendingTotals(transactions) {
  let spent = 0;
  let toDebt = 0;
  let saved = 0;
  let past = 0;
  for (const t of transactions || []) {
    if (t?.type !== 'expense') continue;
    const amount = num(t.amount);
    if (t.pastRecord) past += amount;
    else if (isSavingsMove(t)) saved += amount;
    else {
      spent += amount;
      if (isDebtPayment(t)) toDebt += amount;
    }
  }
  return { spent: cents(spent), toDebt: cents(toDebt), saved: cents(saved), past: cents(past) };
}

const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

/** The line under a spending total, or '' when there's nothing to explain. */
export function spendingNote({ toDebt = 0, saved = 0, past = 0 } = {}) {
  return [
    toDebt >= 0.5 ? `Includes ${usd(toDebt)} paid to debts.` : '',
    saved >= 0.5 ? `${usd(saved)} moved to savings isn’t counted.` : '',
    past >= 0.5 ? `${usd(past)} of earlier payments isn’t counted.` : '',
  ].filter(Boolean).join(' ');
}

const CATCH_UP = /\b(till now|until now|up to now|so far|catch(ing)?[- ]?up|(earlier|past|previous|old) payments?|already paid)\b/i;

/**
 * A hand-typed debt payment that reads like a record of earlier payments ("All payment till
 * now"), not money that left on its date. Only ever asked about, never decided for you.
 */
export function asksIfPast(t) {
  return isDebtPayment(t) && t.pastRecord === undefined && !t.bankTxnId && t.source !== 'bank'
    && CATCH_UP.test(`${t.name || ''} ${t.notes || ''}`);
}

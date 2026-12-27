/**
 * What counts as day-to-day spending: the one definition behind today's total, the 14-day bars,
 * the plan's spending money and the essentials floor.
 *
 * Not day-to-day: bills and subscriptions, debt payments, money moved to your own savings, bank
 * fees and interest, and planned purchases. Safe to spend already keeps bills, debt and savings
 * out of the limit, so counting them as spending too would charge you twice. Bank imports often
 * arrive without being linked to their bill, so the category, the bill's name and what the bank
 * says the payment was are all checked, not only the link.
 */
import { isDebtPayment } from './debtLink.js';
import { sameName } from './recurringLink.js';

// Healthcare and Transport stay in: they're mostly the pharmacy and gas.
const BILL_CATEGORIES = new Set(['Housing', 'Utilities', 'Subscriptions', 'Education', 'Savings', 'Debt Payment']);
// Plaid's own labels: moved to savings or investments, a loan or pay-later payment, a bank charge.
const NOT_SPENDING = /^(TRANSFER_OUT_(SAVINGS|INVESTMENT|ACCOUNT_TRANSFER)|LOAN_PAYMENTS|BANK_FEES)/;
// The same for banks that send only the description.
const OWN_TRANSFER = /keep the change transfer|\btransfer to (my )?(sav(ings)?|chk|checking)\b|^interest charge|\bmaintenance fee\b/i;

const num = (v) => parseFloat(v) || 0;
/** Within `share` of what's expected (or $2). */
const near = (amount, expected, share) => num(expected) > 0 && Math.abs(num(amount) - num(expected)) <= Math.max(2, num(expected) * share);

/** (transaction) => true when it's day-to-day spending. */
export function dayToDay(state) {
  const bills = (state?.recurringItems || []).filter((r) => r && r.isActive !== false && r.type !== 'income');
  const debts = state?.debts || [];
  return (t) => {
    if (t?.type !== 'expense' || isDebtPayment(t) || t.recurringId || t.plannedId) return false;
    if (BILL_CATEGORIES.has(t.category)) return false;
    if (NOT_SPENDING.test(t.bank?.bankDetailed || '') || OWN_TRANSFER.test(t.name || '')) return false;
    if (t.recurringId === '') return true; // you said it isn't a bill
    // Named like a bill and near its amount. Costco groceries aren't the Costco membership.
    if (bills.some((r) => near(t.amount, r.amount, 0.5) && sameName(t, r))) return false;
    // Closer still for a debt: a store's card and the store often share a name.
    return !debts.some((d) => near(t.amount, d.minPayment, 0.15) && sameName(t, d));
  };
}

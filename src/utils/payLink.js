import { billPays } from './billDebts.js';

/**
 * The website where a bill or debt gets paid (`payLink` on a recurring item or a debt), so it's
 * one tap from wherever the payment shows. Only web addresses are ever opened.
 */

/** "chase.com/pay" → "https://chase.com/pay". '' when it isn't a web address. */
export function cleanPayLink(text) {
  const raw = String(text ?? '').trim();
  if (!raw || /\s/.test(raw)) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(raw) ? raw : `https://${raw}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.') && !url.username ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * The link for a bill or a debt. A bill and the debt it pays (or its missed payments) share one,
 * so it only has to be typed on either side.
 */
export function payLinkFor(state, { recurringId, debtId } = {}) {
  const bills = state?.recurringItems || [];
  const debts = state?.debts || [];
  const bill = recurringId ? bills.find((r) => r.id === recurringId) : null;
  const debt = debtId ? debts.find((d) => d.id === debtId) : null;
  const linked = [
    bill,
    debt,
    ...(debt ? bills.filter((r) => r.isActive !== false && (billPays(r, debt.id) || r.id === debt.fromRecurringId)) : []),
    ...(bill ? debts.filter((d) => billPays(bill, d.id) || d.fromRecurringId === bill.id) : []),
  ];
  for (const x of linked) {
    const url = cleanPayLink(x?.payLink);
    if (url) return url;
  }
  return '';
}

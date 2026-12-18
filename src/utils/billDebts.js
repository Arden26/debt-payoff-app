/**
 * Which debts a recurring bill pays. One bill can pay several debts (one Klarna payment that
 * covers three Klarna plans). Stored on the recurring item as `debtIds` (all of them) and `debtId`
 * (the first, which older code and older data use). `debtId: ''` = you said it pays no debt.
 *
 * No imports, so debtSchedule, freedom, missedBills and recurringLink can all use it.
 */
const num = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round(n * 100) / 100;

/** The ids of the debts recurring item `r` pays, first one first. */
export function billDebtIds(r) {
  if (!r || r.type === 'income') return [];
  if (Array.isArray(r.debtIds) && r.debtIds.length) return r.debtIds.filter(Boolean);
  return r.debtId ? [r.debtId] : [];
}

/** True when bill `r` pays debt `debtId`. */
export const billPays = (r, debtId) => Boolean(debtId) && billDebtIds(r).includes(debtId);

/** The link fields for a bill that pays `ids` (none: `debtId: ''`). */
export function debtLinkFields(ids) {
  const list = [...new Set((ids || []).filter(Boolean))];
  return list.length ? { debtId: list[0], debtIds: list } : { debtId: '', debtIds: undefined };
}

/** A debt's usual monthly payment: its minimum, never more than what's left. */
export const monthlyMin = (d) => Math.max(0, Math.min(num(d?.minPayment), num(d?.balance)));

/**
 * How one payment of bill `r` splits across its debts: [{ debtId, amount }] adding up to the bill.
 * By each debt's monthly minimum (equal parts when none has one). Paid-off debts get nothing
 * unless every debt is paid off. Debts that no longer exist are left out.
 */
export function billShares(r, debts) {
  const byId = new Map((debts || []).map((d) => [d.id, d]));
  const list = billDebtIds(r).map((id) => byId.get(id)).filter(Boolean);
  const amount = num(r?.amount);
  if (!list.length) return [];
  if (list.length === 1) return [{ debtId: list[0].id, amount: round2(amount) }];
  const open = list.filter((d) => num(d.balance) > 0);
  const use = open.length ? open : list;
  const weights = use.map(monthlyMin);
  const total = weights.reduce((s, w) => s + w, 0);
  const out = [];
  let given = 0;
  use.forEach((d, i) => {
    const share = i === use.length - 1 ? round2(amount - given) : round2(total > 0 ? (amount * weights[i]) / total : amount / use.length);
    given = round2(given + share);
    out.push({ debtId: d.id, amount: share });
  });
  return out;
}

/** The part of one payment of bill `r` that goes to `debtId` (0 when it doesn't pay it). */
export function billShareFor(r, debts, debtId) {
  return billShares(r, debts).find((s) => s.debtId === debtId)?.amount ?? 0;
}

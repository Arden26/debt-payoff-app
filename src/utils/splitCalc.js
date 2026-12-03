/**
 * Split calculator: share an amount of money across budget categories by percentage.
 * Separate from income and transactions: nothing here is saved, it only does the maths.
 */

export const SPLIT_CATEGORIES = [
  { id: 'bills',    label: 'Bills',                tone: 'expense' },
  { id: 'savings',  label: 'Savings',              tone: 'income' },
  { id: 'shopping', label: 'Shopping',             tone: 'attention' },
  { id: 'everyday', label: 'Day-to-day expenses',  tone: 'primary' },
  { id: 'debt',     label: 'Debt',                 tone: 'debt' },
];

/** Percentages per category. Each breakdown adds up to 100. Debt is extra debt payments, on top of minimums in Bills. */
export const BREAKDOWNS = [
  { id: 'ideal',          label: 'Ideal',          shares: { bills: 50, savings: 15, shopping: 10, everyday: 15, debt: 10 } },
  { id: 'conservative',   label: 'Conservative',   shares: { bills: 60, savings: 15, shopping: 10, everyday: 15, debt: 0 } },
  { id: 'reconstruction', label: 'Reconstruction', shares: { bills: 50, savings: 20, shopping: 5,  everyday: 10, debt: 15 } },
  { id: 'emergency',      label: 'Emergency',      shares: { bills: 80, savings: 0,  shopping: 0,  everyday: 20, debt: 0 } },
];

/** Reads a typed amount like "$1,250.50" as a number of dollars, or 0 if it isn't one. */
export function parseAmount(text) {
  const n = Number(String(text ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Splits `amount` by the breakdown's percentages, to the cent. Rounding leftovers go to the
 * categories that lost the most to rounding, so the parts always add back up to the amount.
 * Returns [{ ...category, percent, amount }] in SPLIT_CATEGORIES order.
 */
export function splitAmount(amount, shares) {
  const cents = Math.round((Number(amount) || 0) * 100);
  const parts = SPLIT_CATEGORIES.map((c, i) => {
    const percent = shares[c.id] ?? 0;
    const exact = (cents * percent) / 100;
    return { ...c, percent, cents: Math.floor(exact), frac: exact - Math.floor(exact), i };
  });
  let left = cents - parts.reduce((s, p) => s + p.cents, 0);
  [...parts]
    .filter((p) => p.percent > 0)
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
    .forEach((p) => { if (left > 0) { p.cents += 1; left -= 1; } });
  return parts.map(({ id, label, tone, percent, cents: c }) => ({ id, label, tone, percent, amount: c / 100 }));
}

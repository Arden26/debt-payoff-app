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

/** Each category gets a whole multiple of this many dollars. */
export const SPLIT_STEP = 5;

/**
 * Splits `amount` by the breakdown's percentages in whole steps of `step` dollars ($5 by
 * default), never handing out more than the amount. Each category first gets its share rounded
 * down to a step; spare steps then go to the categories that lost the most to rounding (never to
 * a 0% one). What can't make a whole step (under `step` in total) is the leftover.
 * Returns { parts: [{ ...category, percent, amount }] in SPLIT_CATEGORIES order, leftover }.
 */
export function splitAmount(amount, shares, step = SPLIT_STEP) {
  const cents = Math.round((Number(amount) || 0) * 100);
  const unit = Math.round(step * 100);
  const units = Math.floor(cents / unit);
  const parts = SPLIT_CATEGORIES.map((c, i) => {
    const percent = shares[c.id] ?? 0;
    const exact = (units * percent) / 100;
    return { ...c, percent, units: Math.floor(exact), frac: exact - Math.floor(exact), i };
  });
  let spare = units - parts.reduce((s, p) => s + p.units, 0);
  [...parts]
    .filter((p) => p.percent > 0)
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
    .forEach((p) => { if (spare > 0) { p.units += 1; spare -= 1; } });
  return {
    parts: parts.map(({ id, label, tone, percent, units: u }) => ({ id, label, tone, percent, amount: (u * unit) / 100 })),
    leftover: (cents - units * unit) / 100,
  };
}

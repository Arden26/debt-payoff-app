import { simulatePayoff, getPriorityOrder, STRATEGIES, MAX_MONTHS, aprOn } from './debtCalc.js';

/**
 * Everything the Strategy card shows, computed with the same month-by-month simulation as the
 * rest of the planner: each strategy's debt-free date, total interest, first "win" and payoff
 * order; an honest recommendation (including when the choice doesn't matter); what extra money
 * per month would buy; and debts whose minimum doesn't cover their interest.
 */

const ORDER = [STRATEGIES.AVALANCHE, STRATEGIES.SNOWBALL, STRATEGIES.HYBRID, STRATEGIES.CUSTOM];

// Differences smaller than this are rounding noise, not a reason to prefer a strategy.
const TIE_DOLLARS = 1;

export function compareStrategies(debts, budget) {
  const active = (debts || []).filter((d) => parseFloat(d.balance) > 0 && parseFloat(d.minPayment) > 0);
  if (!active.length || !(budget > 0)) return null;

  const strategies = active.length > 1 ? ORDER : [STRATEGIES.AVALANCHE];
  const numeric = active.map((d) => ({ ...d, balance: parseFloat(d.balance), apr: parseFloat(d.apr) || 0 }));
  const rows = strategies.map((strategy) => {
    const r = simulatePayoff(active, budget, strategy);
    if (!r) return null;
    const first = r.debtPayoffOrder[0];
    return {
      strategy,
      months: r.payoffMonths,
      interest: r.totalInterest,
      payoffDate: r.payoffDate,
      never: r.payoffMonths >= MAX_MONTHS,
      firstWin: first ? { name: first.name, month: first.month, date: first.date } : null,
      // The debt this strategy sends extra money to first.
      target: getPriorityOrder(numeric, strategy)[0]?.name ?? null,
      order: r.debtPayoffOrder.map((d) => d.name),
      // vs paying only each debt's minimum, with nothing rolled over (strategy-independent)
      savedVsMinimums: { interest: r.interestSaved, months: r.monthsSaved, minimumsNeverEnd: r.minimumsOnlyNeverEnds },
    };
  }).filter(Boolean);
  if (!rows.length) return null;

  const finite = rows.filter((r) => !r.never);
  const bestInterest = finite.length ? Math.min(...finite.map((r) => r.interest)) : null;
  const quickestWin = Math.min(...rows.map((r) => r.firstWin?.month ?? Infinity));
  for (const r of rows) {
    r.cheapest = bestInterest != null && !r.never && r.interest - bestInterest < TIE_DOLLARS;
    r.quickestWin = r.firstWin?.month === quickestWin;
    r.extraInterest = bestInterest != null && !r.never ? Math.max(0, Math.round(r.interest - bestInterest)) : null;
  }

  // Same cost and same finish date for every strategy: the choice genuinely doesn't matter.
  const allSame = rows.every((r) => r.cheapest && r.months === rows[0].months);

  return {
    rows,
    allSame,
    recommendation: recommend(rows, allSame),
    savedVsMinimums: rows[0].savedVsMinimums,
  };
}

function recommend(rows, allSame) {
  const by = Object.fromEntries(rows.map((r) => [r.strategy, r]));
  const aval = by[STRATEGIES.AVALANCHE];
  const snow = by[STRATEGIES.SNOWBALL];

  if (aval?.never) return { strategy: null, kind: 'never' };
  if (allSame || !snow) return { strategy: STRATEGIES.AVALANCHE, kind: 'same' };

  const interestGap = Math.round(snow.interest - aval.interest);
  const winGap = (aval.firstWin?.month ?? 0) - (snow.firstWin?.month ?? 0);
  // Snowball's early win is worth it when it costs little: under $50 or 2% of the interest.
  const cheapWin = interestGap <= Math.max(50, aval.interest * 0.02) && winGap > 0;
  return {
    strategy: cheapWin ? STRATEGIES.SNOWBALL : STRATEGIES.AVALANCHE,
    kind: cheapWin ? 'snowball-cheap' : 'avalanche',
    interestGap,
    winGap,
    snowFirst: snow.firstWin?.name,
    avalFirst: aval.firstWin?.name,
  };
}

/** Debt-free date and savings if `extra` more per month went to debt, for a few amounts. */
export function whatIfExtra(debts, budget, strategy, extras = [50, 100, 250]) {
  const base = simulatePayoff(debts, budget, strategy);
  if (!base) return [];
  return extras.map((extra) => {
    const r = simulatePayoff(debts, budget + extra, strategy);
    if (!r) return null;
    return {
      extra,
      payoffDate: r.payoffDate,
      monthsSaved: Math.max(0, base.payoffMonths - r.payoffMonths),
      interestSaved: Math.max(0, Math.round(base.totalInterest - r.totalInterest)),
      never: r.payoffMonths >= MAX_MONTHS,
    };
  }).filter(Boolean);
}

/**
 * Debts whose minimum payment doesn't cover the interest added each month: on minimums alone
 * the balance never goes down.
 */
export function underwaterDebts(debts) {
  return (debts || [])
    .filter((d) => parseFloat(d.balance) > 0)
    .map((d) => {
      const monthlyInterest = (parseFloat(d.balance) * aprOn(d)) / 1200; // today's rate (a promo rate while it lasts)
      return { id: d.id, name: d.name, minPayment: parseFloat(d.minPayment) || 0, monthlyInterest: Math.round(monthlyInterest * 100) / 100 };
    })
    .filter((d) => d.monthlyInterest > 0 && d.minPayment <= d.monthlyInterest * 1.05);
}

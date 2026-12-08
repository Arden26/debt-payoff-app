/**
 * Debt Payoff Calculator Engine
 *
 * Algorithm design inspired by:
 *   - https://github.com/nielse63/node-debt-snowball (MIT)
 *   - https://github.com/bradymholt/debt-paydown-calculator (MIT)
 *
 * Monthly compound interest: Interest = Balance × (APR / 12 / 100)
 * Extra payments applied to priority debt (waterfall method).
 */

export const STRATEGIES = {
  SNOWBALL: 'snowball',   // Smallest balance first (psychological wins)
  AVALANCHE: 'avalanche', // Highest APR first (mathematically optimal)
  HYBRID: 'hybrid',       // Weighted score: 60% APR rank + 40% balance rank
  CUSTOM: 'custom',       // The order the debts are listed in (the user arranges it)
};

export const STRATEGY_LABELS = {
  [STRATEGIES.SNOWBALL]: 'Debt Snowball',
  [STRATEGIES.AVALANCHE]: 'Debt Avalanche',
  [STRATEGIES.HYBRID]: 'Hybrid',
  [STRATEGIES.CUSTOM]: 'Your order',
};

export const STRATEGY_DESCRIPTIONS = {
  [STRATEGIES.SNOWBALL]: 'Pay smallest balances first for quick wins & motivation.',
  [STRATEGIES.AVALANCHE]: 'Pay highest interest first — saves the most money.',
  [STRATEGIES.HYBRID]: 'Balance of speed and savings using a weighted score.',
  [STRATEGIES.CUSTOM]: 'You choose which debt to attack first, e.g. a loan from family.',
};

export const MAX_MONTHS = 600; // 50-year safety cap

const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** True when the debt has a promotional rate (e.g. 0% for 18 months) with an end date. */
export function hasPromo(debt) {
  return Boolean(debt) && debt.promoEnd && /^\d{4}-\d{2}-\d{2}$/.test(debt.promoEnd)
    && debt.promoApr !== '' && debt.promoApr != null && Number.isFinite(parseFloat(debt.promoApr));
}

/**
 * The APR that applies on a date: the promo rate until the promo ends, then the regular APR.
 * `on` is a Date or a YYYY-MM-DD string (default today).
 */
export function aprOn(debt, on = new Date()) {
  const regular = parseFloat(debt?.apr) || 0;
  if (!hasPromo(debt)) return regular;
  const day = typeof on === 'string' ? on : isoDay(on);
  return day <= debt.promoEnd ? parseFloat(debt.promoApr) || 0 : regular;
}

/**
 * For a debt on a promo rate: when it ends, and the monthly payment that clears the balance by
 * then (so the regular APR never applies). null when there's no promo or it has ended.
 */
export function promoPlan(debt, today = new Date()) {
  if (!hasPromo(debt)) return null;
  const now = typeof today === 'string' ? new Date(`${today}T00:00:00`) : today;
  const end = new Date(`${debt.promoEnd}T00:00:00`);
  if (end < now) return null;
  const balance = parseFloat(debt.balance) || 0;
  // Payments left before it ends, counting this month's.
  const months = Math.max(1, (end.getFullYear() - now.getFullYear()) * 12 + (end.getMonth() - now.getMonth()) + (end.getDate() >= now.getDate() ? 1 : 0));
  const daysLeft = Math.round((end - now) / 86400000);
  return {
    end: debt.promoEnd,
    promoApr: parseFloat(debt.promoApr) || 0,
    regularApr: parseFloat(debt.apr) || 0,
    months,
    daysLeft,
    perMonth: Math.ceil((balance / months) * 100) / 100,
    endingSoon: daysLeft <= 90,
  };
}

/**
 * Run a full payoff simulation month by month.
 *
 * @param {Array<{id,name,balance,apr,minPayment}>} debts
 * @param {number} monthlyBudget  - Total dollars/month for ALL debt payments
 * @param {string} strategy       - STRATEGIES constant
 * @returns {object|null} months, totals and per-debt schedule, or null when there are no debts
 */
export function simulatePayoff(debts, monthlyBudget, strategy) {
  if (!debts || debts.length === 0) return null;

  // A debt with no minimum (a family loan, a card the bank reports $0 due on) is still owed:
  // it's in the plan and gets extra money, it just has nothing due each month.
  const validDebts = debts.filter((d) => parseFloat(d.balance) > 0);
  if (validDebts.length === 0) return null;
  const anyMin = validDebts.some((d) => parseFloat(d.minPayment) > 0);
  if (!anyMin && !(monthlyBudget > 0)) return null;

  // Clone into mutable state
  let state = validDebts.map((d) => ({
    id: d.id,
    name: d.name,
    balance: parseFloat(d.balance),
    apr: parseFloat(d.apr) || 0,
    regularApr: parseFloat(d.apr) || 0,
    promoApr: d.promoApr,
    promoEnd: d.promoEnd,
    minPayment: parseFloat(d.minPayment) || 0,
    totalInterestPaid: 0,
    paidOffMonth: null,
  }));

  // Ensure budget covers at least all minimum payments. A minimum is never more than what's
  // left (a pay-in-4 plan with one payment to go), the same as debtBudget, so the plan never
  // spends more a month than the amount shown next to it.
  const totalMin = state.reduce((s, d) => s + Math.min(d.minPayment, d.balance), 0);
  const effectiveBudget = Math.max(monthlyBudget, totalMin);

  const monthlyData = [];
  const debtPayoffOrder = [];
  let totalInterestPaid = 0;
  let month = 0;

  const startDate = new Date();

  while (state.some((d) => d.balance > 0.005) && month < MAX_MONTHS) {
    month++;
    const monthDate = new Date(
      startDate.getFullYear(),
      startDate.getMonth() + month,
      1
    );

    // The rate this month: a promo rate only while the whole month is inside the promo.
    const periodEnd = isoDay(monthDate);

    // ── Step 1: Accrue monthly interest on all active debts ───────────────
    state = state.map((d) => {
      if (d.balance <= 0.005) return { ...d, balance: 0 };
      d = { ...d, apr: aprOn({ apr: d.regularApr, promoApr: d.promoApr, promoEnd: d.promoEnd }, periodEnd) };
      const interest = d.balance * (d.apr / 100 / 12);
      totalInterestPaid += interest;
      return {
        ...d,
        balance: d.balance + interest,
        totalInterestPaid: d.totalInterestPaid + interest,
      };
    });

    // ── Step 2: Pay minimums on all active debts ──────────────────────────
    const activeDebts = state.filter((d) => d.balance > 0.005);
    const minPaid = activeDebts.reduce(
      (s, d) => s + Math.min(d.minPayment, d.balance),
      0
    );
    let extraBudget = Math.max(0, effectiveBudget - minPaid);

    state = state.map((d) => {
      if (d.balance <= 0.005) return { ...d, balance: 0 };
      const payment = Math.min(d.minPayment, d.balance);
      return { ...d, balance: Math.max(0, d.balance - payment) };
    });

    // ── Step 3: Apply extra budget as waterfall to priority debts ─────────
    const priority = getPriorityOrder(
      state.filter((d) => d.balance > 0.005),
      strategy
    );

    for (const target of priority) {
      if (extraBudget < 0.005) break;
      const idx = state.findIndex((d) => d.id === target.id);
      const applied = Math.min(extraBudget, state[idx].balance);
      state[idx] = {
        ...state[idx],
        balance: Math.max(0, state[idx].balance - applied),
      };
      extraBudget -= applied;
    }

    // ── Step 4: Record newly paid-off debts ───────────────────────────────
    state = state.map((d) => {
      if (d.paidOffMonth === null && d.balance <= 0.005) {
        debtPayoffOrder.push({
          id: d.id,
          name: d.name,
          month,
          date: formatDate(monthDate),
          totalInterest: Math.round(d.totalInterestPaid * 100) / 100,
        });
        return { ...d, balance: 0, paidOffMonth: month };
      }
      return d;
    });

    // ── Snapshot this month ───────────────────────────────────────────────
    const balances = {};
    state.forEach((d) => {
      balances[d.id] = Math.round(d.balance * 100) / 100;
    });

    monthlyData.push({
      month,
      date: formatDate(monthDate),
      balances,
      totalBalance: Math.round(state.reduce((s, d) => s + d.balance, 0) * 100) / 100,
    });
  }

  // Compare to minimum-payments-only scenario
  const minOnlyResult = simulateMinimumOnly(validDebts);

  return {
    months: monthlyData,
    totalInterest: Math.round(totalInterestPaid * 100) / 100,
    interestSaved: Math.round(
      Math.max(0, minOnlyResult.totalInterest - totalInterestPaid) * 100
    ) / 100,
    monthsSaved: Math.max(0, minOnlyResult.months - month),
    // When a minimum doesn't cover the interest, paying minimums alone never finishes and the
    // "saved" figures above are meaningless (they grow to the 50-year cap). Callers check this.
    minimumsOnlyNeverEnds: minOnlyResult.months >= MAX_MONTHS,
    neverEnds: month >= MAX_MONTHS,
    payoffDate: monthlyData[monthlyData.length - 1]?.date ?? 'N/A',
    payoffMonths: month,
    debtPayoffOrder,
    strategy,
  };
}

/**
 * Simulate paying only minimum payments (for comparison baseline).
 * Uses 1% balance floor as minimum to prevent infinite loops on low-APR debts.
 */
function simulateMinimumOnly(debts) {
  let state = debts.map((d) => ({
    ...d,
    balance: parseFloat(d.balance),
    apr: parseFloat(d.apr) || 0,
    minPayment: parseFloat(d.minPayment) || 0,
  }));

  let totalInterest = 0;
  let month = 0;
  const start = new Date();

  while (state.some((d) => d.balance > 0.005) && month < MAX_MONTHS) {
    month++;
    const periodEnd = isoDay(new Date(start.getFullYear(), start.getMonth() + month, 1));
    state = state.map((d) => {
      if (d.balance <= 0.005) return { ...d, balance: 0 };
      const interest = d.balance * (aprOn(d, periodEnd) / 100 / 12);
      totalInterest += interest;
      const newBalance = d.balance + interest;
      // Floor: max of stated minimum or 1% of balance (prevents infinite loop)
      const payment = Math.max(d.minPayment, newBalance * 0.01);
      return { ...d, balance: Math.max(0, newBalance - payment) };
    });
  }

  return { months: month, totalInterest: Math.round(totalInterest * 100) / 100 };
}

/**
 * Sort debts by strategy priority (highest priority = index 0).
 */
export function getPriorityOrder(activeDebts, strategy) {
  if (activeDebts.length === 0) return [];

  switch (strategy) {
    case STRATEGIES.SNOWBALL:
      return [...activeDebts].sort((a, b) => a.balance - b.balance);

    case STRATEGIES.AVALANCHE:
      return [...activeDebts].sort((a, b) => b.apr - a.apr);

    case STRATEGIES.HYBRID: {
      const maxBal = Math.max(...activeDebts.map((d) => d.balance));
      const maxApr = Math.max(...activeDebts.map((d) => d.apr));
      // Avoid division by zero
      return [...activeDebts].sort((a, b) => {
        const scoreA =
          (maxApr > 0 ? (a.apr / maxApr) * 0.6 : 0) +
          (maxBal > 0 ? (1 - a.balance / maxBal) * 0.4 : 0);
        const scoreB =
          (maxApr > 0 ? (b.apr / maxApr) * 0.6 : 0) +
          (maxBal > 0 ? (1 - b.balance / maxBal) * 0.4 : 0);
        return scoreB - scoreA;
      });
    }

    // Custom: keep the order the debts are listed in.
    case STRATEGIES.CUSTOM:
    default:
      return activeDebts;
  }
}

// ─── Utilities ───────────────────────────────────────────────────────────────

export function formatCurrency(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount ?? 0);
}

export function formatCurrencyExact(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount ?? 0);
}

export function formatMonths(months) {
  if (!months || months <= 0) return '—';
  const years = Math.floor(months / 12);
  const mo = months % 12;
  if (years === 0) return `${mo}mo`;
  if (mo === 0) return `${years}yr`;
  return `${years}yr ${mo}mo`;
}

function formatDate(date) {
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

/**
 * Convert biweekly paycheck to monthly equivalent.
 * 26 paychecks / year ÷ 12 months = 2.1667 paychecks/month
 */
export function biweeklyToMonthly(biweeklyAmount) {
  return (biweeklyAmount * 26) / 12;
}

/**
 * 50/30/20 rule recommendation for debt payments.
 */
export function calcBudgetRecommendation(monthlyIncome) {
  return {
    needs: monthlyIncome * 0.5,
    wants: monthlyIncome * 0.3,
    debtAndSavings: monthlyIncome * 0.2,
  };
}

/**
 * Generate a unique ID without external deps.
 */
export function generateId() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Chart color palette for debts (accessible, distinct colors).
 */
export const DEBT_COLORS = [
  '#E0995F', // peach
  '#7D9468', // sage
  '#C98BA0', // rose
  '#6E9EA8', // dusk teal
  '#B89B72', // sand
  '#A88BB0', // plum
  '#C7735A', // clay
  '#6FA88A', // fern
  '#7F97AE', // dusk blue
  '#A3976A', // olive
];

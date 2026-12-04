import { simulatePayoff, STRATEGIES, aprOn } from './debtCalc.js';
import { buildIncomePlan, SPEND_GROUP } from './incomePlan.js';

/**
 * The numbers "What to do next" works from, taken from the Plan (buildIncomePlan), so the spare
 * money here is the same sum as "Left each month" there. Null until income is logged.
 */
export function planOverride(plan) {
  if (!plan?.ready) return null;
  const o = plan.overview;
  return {
    avgMonthlyIncome: o.income,
    totalNeeds: o.bills,
    totalWants: o.everyday + o.shopping,
    totalSavings: o.savings,
    wantsBreakdown: Object.fromEntries(
      Object.entries(plan.byCategory).filter(([c]) => (SPEND_GROUP[c] ?? 'everyday') !== 'bills' && c !== 'Savings')
    ),
    currentDebt: o.debt,
  };
}

/**
 * Where spare money should go: urgent goals, then high-interest debt, then other goals and debt.
 * `override` lets a caller supply the numbers it already shows ({ avgMonthlyIncome, totalNeeds,
 * totalWants, wantsBreakdown, currentDebt }) so this matches the rest of that page. currentDebt is
 * what already goes to debt each month (defaults to the minimums).
 */
export function generatePersonalizedPlan(state, override) {
  const debts = state.debts || [];
  const savingsGoals = state.savingsGoals || [];
  const analysis = override ?? planOverride(buildIncomePlan(state));
  if (!analysis) return null;
  const { avgMonthlyIncome, totalNeeds, totalWants } = analysis;

  if (avgMonthlyIncome <= 0) return null;

  // Active debts sorted by APR descending (highest interest first)
  const activeDebts = debts
    .filter(d => parseFloat(d.balance) > 0)
    .map(d => ({
      ...d,
      balance: parseFloat(d.balance) || 0,
      apr: aprOn(d), // today's rate (a promo rate while it lasts)
      minPayment: parseFloat(d.minPayment) || 0,
      monthlyInterest: (parseFloat(d.balance) || 0) * (aprOn(d) / 12 / 100),
    }))
    .sort((a, b) => b.apr - a.apr);

  // A minimum is never more than what's left (same as debtBudget).
  const totalMins = activeDebts.reduce((s, d) => s + Math.min(d.minPayment, d.balance), 0);

  // Disposable = income - needs - wants - what you already move to savings - what already goes
  // to debt (at least the minimums). The same sum as "Left each month" on What you can afford,
  // so the two never disagree.
  const debtOut = Math.max(totalMins, override?.currentDebt ?? 0);
  const saving = analysis.totalSavings ?? 0;
  const disposable = avgMonthlyIncome - totalNeeds - totalWants - saving - debtOut;

  // Active goals sorted by urgency (closest deadline first)
  const today = new Date();
  const activeGoals = savingsGoals
    .filter(g => (g.currentAmount || 0) < (g.targetAmount || 0))
    .map(g => {
      const needed = (g.targetAmount || 0) - (g.currentAmount || 0);
      const daysLeft = g.deadline
        ? Math.max(1, (new Date(g.deadline + 'T00:00:00') - today) / (1000 * 60 * 60 * 24))
        : 730;
      const monthsLeft = Math.max(1, daysLeft / 30.4);
      const monthlyNeeded = needed / monthsLeft;
      return { ...g, needed, monthsLeft: Math.ceil(monthsLeft), monthlyNeeded };
    })
    .sort((a, b) => a.monthsLeft - b.monthsLeft);

  const allocations = [];
  let pool = Math.max(0, disposable); // money left to allocate

  // Helper: push allocation and deduct from pool
  const alloc = (item) => {
    allocations.push(item);
    pool = Math.max(0, pool - item.amount);
  };

  // --- Step 1: Urgent savings goals (deadline ≤ 6 months) ---
  activeGoals
    .filter(g => g.monthsLeft <= 6)
    .forEach(g => {
      if (pool <= 0) return;
      const amount = Math.min(pool, Math.ceil(g.monthlyNeeded / 5) * 5);
      alloc({
        type: 'savings', id: g.id, name: g.name, amount,
        urgency: 'urgent',
        tag: `⏰ Deadline in ${g.monthsLeft} month${g.monthsLeft !== 1 ? 's' : ''}`,
        reason: `You need $${Math.ceil(g.monthlyNeeded)}/mo to reach your $${Math.round(g.targetAmount).toLocaleString()} goal on time.`,
        onTrack: amount >= g.monthlyNeeded,
        monthsToComplete: amount > 0 ? Math.ceil(g.needed / amount) : null,
      });
    });

  // --- Step 2: High-interest debt (APR > 8%) — avalanche method ---
  const highInterestDebts = activeDebts.filter(d => d.apr > 8);
  if (highInterestDebts.length > 0 && pool > 0) {
    const topDebt = highInterestDebts[0];
    const extraPct = Math.min(0.7, 0.4 + (topDebt.apr - 8) / 50);
    const extraPayment = Math.max(10, Math.round((pool * extraPct) / 5) * 5);
    const amount = Math.min(pool, extraPayment);

    // Run the same month-by-month waterfall simulation the rest of the app
    // uses (debtCalc.js) instead of a standalone single-debt amortization
    // formula — that formula ignored the other debts' minimums and the
    // snowball effect as they pay off, and could disagree with the numbers
    // shown everywhere else for the same strategy/payment.
    const simBudget = debtOut + amount;
    const sim = simulatePayoff(activeDebts, simBudget, STRATEGIES.AVALANCHE);
    const payoffEntry = sim?.debtPayoffOrder.find((d) => d.id === topDebt.id);
    const monthsToPayoff = payoffEntry ? payoffEntry.month : null;

    alloc({
      type: 'debt', id: topDebt.id, name: topDebt.name, amount,
      apr: topDebt.apr,
      urgency: 'high',
      tag: `🔥 ${topDebt.apr}% APR`,
      reason: `This debt costs you ~$${Math.round(topDebt.monthlyInterest)}/mo in interest. Paying it down first is your highest guaranteed return.`,
      monthsToPayoff,
    });
  }

  // --- Step 3: Non-urgent savings goals ---
  activeGoals
    .filter(g => g.monthsLeft > 6)
    .forEach(g => {
      if (pool <= 0) return;
      const amount = Math.min(pool, Math.ceil(g.monthlyNeeded / 5) * 5);
      alloc({
        type: 'savings', id: g.id, name: g.name, amount,
        urgency: 'normal',
        tag: `🎯 ${g.monthsLeft} months left`,
        reason: `Save $${Math.ceil(g.monthlyNeeded)}/mo to hit $${Math.round(g.targetAmount).toLocaleString()} by your target date.`,
        onTrack: amount >= g.monthlyNeeded,
        monthsToComplete: amount > 0 ? Math.ceil(g.needed / amount) : null,
      });
    });

  // --- Step 4: Lower-interest debt with remainder ---
  const lowInterestDebts = activeDebts.filter(d => d.apr <= 8);
  if (lowInterestDebts.length > 0 && pool > 20) {
    const debt = lowInterestDebts[0];
    const amount = Math.round(pool * 0.6 / 5) * 5;
    if (amount > 0) {
      alloc({
        type: 'debt', id: debt.id, name: debt.name, amount,
        apr: debt.apr,
        urgency: 'low',
        tag: `💳 ${debt.apr}% APR`,
        reason: `Lower interest — good to pay down steadily while balancing savings.`,
      });
    }
  }

  // --- Build what-to-cut suggestions ---
  const cuts = Object.entries(analysis.wantsBreakdown)
    .filter(([, amt]) => amt > 20)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([cat, avg]) => {
      const cutAmt = Math.round(avg * 0.2 / 5) * 5;
      return { category: cat, currentAvg: Math.round(avg), cutAmount: cutAmt };
    });

  // --- Timeline milestones ---
  const timeline = [];
  allocations.forEach(a => {
    if (a.type === 'debt' && a.monthsToPayoff) {
      const d = new Date();
      d.setMonth(d.getMonth() + a.monthsToPayoff);
      timeline.push({
        label: `${a.name} paid off`,
        date: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        type: 'debt',
        months: a.monthsToPayoff,
      });
    }
    if (a.type === 'savings' && a.monthsToComplete) {
      const d = new Date();
      d.setMonth(d.getMonth() + a.monthsToComplete);
      timeline.push({
        label: `${a.name} goal reached`,
        date: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        type: 'savings',
        months: a.monthsToComplete,
      });
    }
  });
  timeline.sort((a, b) => a.months - b.months);

  return {
    canPlan: true,
    income: avgMonthlyIncome,
    totalNeeds,
    totalWants,
    totalMins,
    disposable,
    allocations,
    leftover: pool,
    cuts,
    timeline,
    hasDebts: activeDebts.length > 0,
    hasGoals: activeGoals.length > 0,
  };
}

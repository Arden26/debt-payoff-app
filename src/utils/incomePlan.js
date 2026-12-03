import { addDays, toISODate } from './formatters.js';
import { debtBudget } from './insights.js';
import { BREAKDOWNS, splitAmount } from './splitCalc.js';

/**
 * "What you can afford": a budget and a healthy-debt limit worked out from the person's own data
 * every time it's shown, instead of fixed rules.
 *
 *  1. Income: the last 13 weeks (about 3 months) of logged income, bucketed by week.
 *  2. Steadiness: how much weekly income swings (coefficient of variation). The more it swings,
 *     the bigger the cushion, so the plan runs on a "safe" income below the average.
 *  3. Spending: what actually went to bills, shopping and day-to-day over the same weeks.
 *  4. Plan: the split breakdown that fits that spending, steadiness and debt.
 *  5. Healthy debt: the 20/10 rule on the safe income, tightened by what's actually left after
 *     bills and day-to-day. The plain 20/10 rule on average income is the outer limit.
 */

export const INCOME_WEEKS = 13;
export const DEBT_PAYMENT_LIMIT = 0.10; // 20/10 rule: debt payments ≤ 10% of monthly take-home
export const DEBT_BALANCE_LIMIT = 0.20; // 20/10 rule: debt owed ≤ 20% of yearly take-home
export const MIN_SAVINGS_SHARE = 0.05;  // always leave at least this much for savings
export const MAX_CUSHION = 0.30;
export const NEW_CUSHION = 0.10;        // cushion while there are fewer than 4 weeks to judge steadiness
const PAYOFF_MONTHS = 24;               // a healthy balance can be cleared in 2 years at the healthy payment

const WEEKS_PER_MONTH = 52 / 12;
const DAY = 86400000;
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / DAY);
const pct = (n) => `${Math.round(n * 100)}%`;
const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

/** Which split category each spending category counts towards. */
export const SPEND_GROUP = {
  Housing: 'bills', Utilities: 'bills', Healthcare: 'bills', Transport: 'bills',
  Subscriptions: 'bills', Education: 'bills',
  Shopping: 'shopping', Entertainment: 'shopping', Personal: 'shopping',
  Food: 'everyday', Other: 'everyday',
  'Debt Payment': 'debt',
  Savings: 'savings',
};

/** The window: the last 13 weeks, or fewer if history is shorter. */
function incomeWindow(transactions, today) {
  const end = toISODate(today);
  const income = (transactions || []).filter((t) => t.type === 'income' && t.date && t.date <= end && (t.amount || 0) > 0);
  if (income.length === 0) return { end, weeks: 0, income };
  const first = income.reduce((min, t) => (t.date < min ? t.date : min), end);
  const weeks = Math.min(INCOME_WEEKS, Math.floor(daysBetween(first, end) / 7) + 1);
  return { end, weeks, start: addDays(end, -(weeks * 7 - 1)), income };
}

/**
 * Average weekly and monthly income over the window, plus how much it swings week to week.
 * Weeks run back from today, so a weekly paycheck lands in its own week.
 */
export function incomeAverage(transactions, today = new Date()) {
  const { end, weeks, start, income } = incomeWindow(transactions, today);
  const recent = weeks ? income.filter((t) => t.date >= start) : [];
  if (recent.length === 0) {
    return { weekly: 0, monthly: 0, total: 0, weeks: 0, entries: 0, partial: false, weekTotals: [], swing: 0 };
  }

  const weekTotals = Array(weeks).fill(0); // oldest first
  for (const t of recent) weekTotals[weeks - 1 - Math.floor(daysBetween(t.date, end) / 7)] += t.amount;
  const total = weekTotals.reduce((s, v) => s + v, 0);
  const weekly = total / weeks;
  const sd = Math.sqrt(weekTotals.reduce((s, v) => s + (v - weekly) ** 2, 0) / weeks);
  return {
    weekly,
    monthly: weekly * WEEKS_PER_MONTH,
    total,
    weeks,
    entries: recent.length,
    partial: weeks < INCOME_WEEKS,
    weekTotals,
    swing: weekly > 0 ? sd / weekly : 0,
  };
}

/** How steady income is, and the cushion to keep under the average because of it. */
export function incomeSteadiness(avg) {
  if (avg.weeks < 4) return { label: 'new', cushion: NEW_CUSHION };
  const cushion = Math.min(MAX_CUSHION, avg.swing / 2);
  const label = avg.swing < 0.15 ? 'steady' : avg.swing < 0.35 ? 'variable' : 'irregular';
  return { label, cushion };
}

/** Average monthly spending per split category over the same weeks as the income average. */
export function spendingAverage(transactions, weeks, today = new Date()) {
  const out = { bills: 0, shopping: 0, everyday: 0, debt: 0, savings: 0 };
  if (!weeks) return out;
  const end = toISODate(today);
  const start = addDays(end, -(weeks * 7 - 1));
  for (const t of transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < start || t.date > end) continue;
    out[SPEND_GROUP[t.category] ?? 'everyday'] += t.amount || 0;
  }
  for (const k of Object.keys(out)) out[k] = (out[k] / weeks) * WEEKS_PER_MONTH;
  return out;
}

/**
 * Healthy debt for this income: payment and balance ceilings, and how today's debts compare.
 * `room` (optional) is what's left each month after bills, day-to-day and a little savings;
 * payments above it would squeeze essentials even if they pass the 10% rule.
 */
export function debtHealth(monthlyIncome, debts, settings, { room = Infinity, outerIncome = monthlyIncome } = {}) {
  const active = (debts || []).filter((d) => parseFloat(d.balance) > 0);
  const payments = debtBudget(settings, active);
  const balance = active.reduce((s, d) => s + (parseFloat(d.balance) || 0), 0);
  const ruleMax = monthlyIncome * DEBT_PAYMENT_LIMIT;
  const maxPayments = Math.max(0, Math.min(ruleMax, room, outerIncome * DEBT_PAYMENT_LIMIT));
  const maxBalance = Math.max(0, Math.min(
    monthlyIncome * 12 * DEBT_BALANCE_LIMIT,
    maxPayments * PAYOFF_MONTHS,
    outerIncome * 12 * DEBT_BALANCE_LIMIT,
  ));
  return {
    payments,
    balance,
    maxPayments,
    maxBalance,
    limitedByRoom: room < ruleMax,
    outerPayments: outerIncome * DEBT_PAYMENT_LIMIT,
    outerBalance: outerIncome * 12 * DEBT_BALANCE_LIMIT,
    paymentsOk: payments <= maxPayments + 0.005,
    balanceOk: balance <= maxBalance + 0.005,
    hasDebts: active.length > 0,
    highInterest: active.some((d) => (parseFloat(d.apr) || 0) >= 20),
  };
}

const plan = (id) => BREAKDOWNS.find((b) => b.id === id);

/** Picks the breakdown that fits, with the reason. */
export function recommendPlan({ planMonthly, spend, steadiness, health }) {
  const billsShare = planMonthly > 0 ? spend.bills / planMonthly : 0;
  const essentialShare = planMonthly > 0 ? (spend.bills + spend.everyday) / planMonthly : 0;

  if (billsShare > 0.6 || essentialShare > 0.85) {
    return { id: 'emergency', reason: `Bills and day-to-day costs take ${pct(essentialShare)} of your income, so Emergency keeps the essentials covered first.` };
  }
  if (billsShare > 0.5) {
    return { id: 'conservative', reason: `Bills take ${pct(billsShare)} of your income, more than the 50% the other plans allow, so Conservative fits.` };
  }
  if (health.hasDebts && (!health.balanceOk || !health.paymentsOk || health.highInterest)) {
    const why = !health.balanceOk
      ? `you owe ${usd(health.balance)}, above the healthy ${usd(health.maxBalance)} for your income`
      : !health.paymentsOk
        ? `your debt payments are above the healthy ${usd(health.maxPayments)} a month`
        : 'you have high-interest debt (20% APR or more)';
    return { id: 'reconstruction', reason: `Reconstruction puts 15% toward debt and 20% to savings, because ${why}.` };
  }
  if (steadiness.label === 'irregular') {
    return { id: 'conservative', reason: 'Your income swings a lot week to week, so Conservative keeps more aside for bills.' };
  }
  return { id: 'ideal', reason: 'Your bills fit within half your income and your debt is in a healthy range, so Ideal fits.' };
}

/**
 * Everything the "What you can afford" section shows, from the app's state.
 * `planId` lets the person look at a different breakdown than the recommended one.
 */
export function buildIncomePlan(state, { today = new Date(), planId } = {}) {
  const avg = incomeAverage(state?.transactions, today);
  if (avg.entries === 0) return { avg, ready: false };

  const steadiness = incomeSteadiness(avg);
  const planWeekly = avg.weekly * (1 - steadiness.cushion);
  const planMonthly = planWeekly * WEEKS_PER_MONTH;
  const spend = spendingAverage(state.transactions, avg.weeks, today);
  const hasSpending = spend.bills + spend.everyday + spend.shopping > 0;
  const room = hasSpending ? planMonthly * (1 - MIN_SAVINGS_SHARE) - spend.bills - spend.everyday : Infinity;
  const health = debtHealth(planMonthly, state.debts, state.settings, { room, outerIncome: avg.monthly });

  const recommended = recommendPlan({ planMonthly, spend, steadiness, health });
  const chosen = plan(planId) ?? plan(recommended.id);
  const week = splitAmount(planWeekly, chosen.shares);
  const month = splitAmount(planMonthly, chosen.shares);

  const why = [];
  const weeksText = `${avg.weeks} week${avg.weeks === 1 ? '' : 's'}`;
  why.push(steadiness.label === 'new'
    ? `You’ve logged ${weeksText} of income, averaging ${usd(avg.weekly)} a week. That’s too soon to tell how steady it is, so this plans on ${pct(steadiness.cushion)} less, ${usd(planWeekly)} a week.`
    : `Your income averaged ${usd(avg.weekly)} a week over ${weeksText} and swings about ${pct(avg.swing)} week to week (${steadiness.label}), so this plans on ${usd(planWeekly)} a week${steadiness.cushion > 0.005 ? `, ${pct(steadiness.cushion)} under your average` : ''}.`);
  if (hasSpending) {
    why.push(`You’ve spent about ${usd(spend.bills)} a month on bills and ${usd(spend.everyday)} on day-to-day.`);
  }
  why.push(recommended.reason);
  why.push(health.limitedByRoom
    ? `Healthy debt payments: up to ${usd(health.maxPayments)} a month, which is what’s left after bills, day-to-day and 5% savings (the 10% rule would allow ${usd(planMonthly * DEBT_PAYMENT_LIMIT)}).`
    : `Healthy debt payments: up to ${usd(health.maxPayments)} a month (10% of planned income). Healthy total owed: up to ${usd(health.maxBalance)}.`);

  return {
    ready: true,
    avg,
    steadiness,
    planWeekly,
    planMonthly,
    spend,
    hasSpending,
    health,
    recommendedId: recommended.id,
    plan: chosen,
    week,
    month,
    why,
  };
}

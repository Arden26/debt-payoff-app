import { addDays, toISODate } from './formatters.js';
import { BREAKDOWNS, splitAmount, SPLIT_STEP, chosenPlanId } from './splitCalc.js';
import { debtPaymentSummary, isDebtPayment } from './debtLink.js';
import { isSavingsMove, spendCategory } from './spending.js';
import { countedIncome } from './incomeSource.js';
import { flexPlan, FLEX_ID } from './flexPlan.js';

/**
 * "What you can afford": a budget and a healthy-debt limit worked out from the person's own data
 * every time it's shown, instead of fixed rules.
 *
 *  1. Income: the last 13 weeks (about 3 months) of logged income, bucketed by week. Only income
 *     that counts under Settings → Main income (cash, bank or both, see utils/incomeSource.js).
 *  2. Steadiness: how much weekly income swings (coefficient of variation). The more it swings,
 *     the bigger the cushion, so the plan runs on a "safe" income below the average.
 *  3. Spending: what actually went to bills, shopping and day-to-day over the same weeks.
 *  4. Plan: with recurring bills in the app, the Flexible plan (utils/flexPlan.js), worked out
 *     from those bills and every income you log. Without any, the split breakdown that fits that spending, steadiness and debt.
 *  5. Healthy debt: the 20/10 rule on the safe income, tightened by what's actually left after
 *     bills and day-to-day, but never below the minimums you already owe each month (they're due
 *     either way). The plain 20/10 rule on average income is the outer limit.
 *  6. Debt minimums are required, so they come off the top of the plan before it's split; the
 *     Debt slice is extra on top of them.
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
function incomeWindow(transactions, today, settings) {
  const end = toISODate(today);
  const income = countedIncome(transactions, settings).filter((t) => t.date && t.date <= end);
  if (income.length === 0) return { end, weeks: 0, income };
  const first = income.reduce((min, t) => (t.date < min ? t.date : min), end);
  const weeks = Math.min(INCOME_WEEKS, Math.floor(daysBetween(first, end) / 7) + 1);
  return { end, weeks, start: addDays(end, -(weeks * 7 - 1)), income };
}

/**
 * Average weekly and monthly income over the window, plus how much it swings week to week.
 * Weeks run back from today, so a weekly paycheck lands in its own week.
 */
export function incomeAverage(transactions, today = new Date(), settings) {
  const { end, weeks, start, income } = incomeWindow(transactions, today, settings);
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
    if (t.type !== 'expense' || t.pastRecord || !t.date || t.date < start || t.date > end) continue;
    // Same rule as everywhere else: a payment linked to a debt is a debt payment.
    out[isDebtPayment(t) ? 'debt' : isSavingsMove(t) ? 'savings' : SPEND_GROUP[t.category] ?? 'everyday'] += t.amount || 0;
  }
  for (const k of Object.keys(out)) out[k] = (out[k] / weeks) * WEEKS_PER_MONTH;
  return out;
}

/** Average monthly spending per app category over the same weeks (debt payments left out). */
export function categoryAverage(transactions, weeks, today = new Date()) {
  const out = {};
  if (!weeks) return out;
  const end = toISODate(today);
  const start = addDays(end, -(weeks * 7 - 1));
  for (const t of transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < start || t.date > end || isDebtPayment(t)) continue;
    const c = spendCategory(t);
    out[c] = (out[c] || 0) + (t.amount || 0);
  }
  for (const k of Object.keys(out)) out[k] = (out[k] / weeks) * WEEKS_PER_MONTH;
  return out;
}

/**
 * Healthy debt for this income: payment and balance ceilings, and how today's debts compare.
 * `room` (optional) is what's left each month after bills, day-to-day and a little savings;
 * payments above it would squeeze essentials even if they pass the 10% rule. Room never takes
 * the limit below the minimums you owe (they're due regardless), so it can't come out as $0
 * while you have payments to make.
 * `paid` is { minimums, planned, monthly } from debtPaymentSummary; without it, payments are
 * minimums + extra.
 */
export function debtHealth(monthlyIncome, debts, settings, { room = Infinity, outerIncome = monthlyIncome, paid } = {}) {
  const active = (debts || []).filter((d) => parseFloat(d.balance) > 0);
  const summary = paid ?? debtPaymentSummary({ debts: active, settings, transactions: [] }, { weeks: 0 });
  const payments = summary.monthly;
  const balance = active.reduce((s, d) => s + (parseFloat(d.balance) || 0), 0);
  const ruleMax = monthlyIncome * DEBT_PAYMENT_LIMIT;
  const outerMax = outerIncome * DEBT_PAYMENT_LIMIT;
  const floor = Math.min(ruleMax, outerMax, summary.minimums);
  const maxPayments = Math.max(0, floor, Math.min(ruleMax, room, outerMax));
  const maxBalance = Math.max(0, Math.min(
    monthlyIncome * 12 * DEBT_BALANCE_LIMIT,
    maxPayments * PAYOFF_MONTHS,
    outerIncome * 12 * DEBT_BALANCE_LIMIT,
  ));
  return {
    payments,
    minimums: summary.minimums,
    planned: summary.planned,
    logged: Boolean(summary.logged),
    balance,
    maxPayments,
    maxBalance,
    room,
    limitedByRoom: room < ruleMax,
    outerPayments: outerMax,
    outerBalance: outerIncome * 12 * DEBT_BALANCE_LIMIT,
    paymentsOk: payments <= maxPayments + 0.005,
    balanceOk: balance <= maxBalance + 0.005,
    hasDebts: active.length > 0,
    highInterest: active.some((d) => (parseFloat(d.apr) || 0) >= 20),
  };
}

/** Rounds up to the split step so the rest of the plan stays in whole $5 steps. */
const stepUp = (n) => Math.ceil(n / SPLIT_STEP - 1e-9) * SPLIT_STEP;
const stepDown = (n) => Math.floor(n / SPLIT_STEP + 1e-9) * SPLIT_STEP;

/**
 * Splits `amount` by the breakdown after taking the required debt minimums off the top. The
 * Debt row is the minimums plus its own share. Returns splitAmount's shape plus `required`
 * and `short` (how much the minimums are above the amount, if they are).
 */
export function splitWithMinimums(amount, shares, minimums) {
  const need = minimums > 0 ? stepUp(minimums) : 0;
  const required = Math.min(need, stepDown(Math.max(0, amount)));
  const split = splitAmount(Math.max(0, amount - required), shares);
  return {
    ...split,
    parts: split.parts.map((p) => (p.id === 'debt' ? { ...p, required, amount: p.amount + required } : p)),
    required,
    short: Math.max(0, minimums - amount),
  };
}

/**
 * Splits an amount by a plan's shares. The Flexible plan's shares already hold the debt minimums
 * (`shares.minimums` percent of the amount), so nothing comes off the top first.
 */
function splitFor(amount, shares, minimums) {
  if (shares.minimums == null) return splitWithMinimums(amount, shares, minimums);
  const split = splitAmount(Math.max(0, amount), shares);
  const parts = split.parts.map((p) => {
    const part = { ...p, percent: Math.round(p.percent) };
    return p.id === 'debt' ? { ...part, required: Math.min(p.amount, stepUp((amount * shares.minimums) / 100)) } : part;
  });
  return { ...split, parts, required: parts.find((p) => p.id === 'debt').required, short: 0 };
}

/** One sentence on what income the plan uses and why. */
function planOnText(avg, steadiness, planWeekly, weeksText) {
  if (steadiness.label === 'new') {
    return `You’ve logged ${weeksText} of income, averaging ${usd(avg.weekly)} a week. That’s too soon to tell how steady your pay is, so this plans on ${pct(steadiness.cushion)} less: ${usd(planWeekly)} a week.`;
  }
  if (steadiness.cushion <= 0.005) {
    return `Your pay averaged ${usd(avg.weekly)} a week over the last ${weeksText} and stayed about the same each week, so this plans on all of it.`;
  }
  return `Your pay averaged ${usd(avg.weekly)} a week over the last ${weeksText}, but it changes by about ${pct(avg.swing)} from week to week. To leave a cushion for slower weeks, this plans on ${usd(planWeekly)} a week, ${pct(steadiness.cushion)} under your average.`;
}

/** Picks the breakdown that fits, with the reason. */
export function recommendPlan({ planMonthly, spend, steadiness, health }) {
  const billsShare = planMonthly > 0 ? spend.bills / planMonthly : 0;
  const essentialShare = planMonthly > 0 ? (spend.bills + spend.everyday) / planMonthly : 0;

  if (billsShare > 0.6 || essentialShare > 0.85) {
    return { id: 'emergency', reason: `Bills and day-to-day costs take ${pct(essentialShare)} of the income this plans on, so Emergency puts everything toward essentials first.` };
  }
  if (billsShare > 0.5) {
    return { id: 'conservative', reason: `Bills take ${pct(billsShare)} of the income this plans on. Ideal and Reconstruction only leave 50% for bills, so Conservative (60%) fits better.` };
  }
  if (health.hasDebts && (!health.balanceOk || !health.paymentsOk || health.highInterest)) {
    const why = !health.balanceOk
      ? `you owe ${usd(health.balance)}, above the healthy ${usd(health.maxBalance)} for your income`
      : !health.paymentsOk
        ? `your debt payments are above the healthy ${usd(health.maxPayments)} a month`
        : 'you have high-interest debt (20% APR or more)';
    return { id: 'reconstruction', reason: `Reconstruction puts an extra 15% toward debt and 20% into savings, because ${why}.` };
  }
  if (steadiness.label === 'irregular') {
    return { id: 'conservative', reason: 'Your pay changes a lot from week to week, so Conservative keeps more aside for bills.' };
  }
  return { id: 'ideal', reason: 'Your bills fit in half of your income and your debt is in a healthy range, so Ideal fits.' };
}

/**
 * Everything the "What you can afford" section shows, from the app's state.
 * The breakdown is your plan (see chosenPlanId): the one you picked, or else the recommended one.
 * `planId` overrides it, to look at another breakdown.
 */
export function buildIncomePlan(state, { today = new Date(), planId } = {}) {
  const avg = incomeAverage(state?.transactions, today, state?.settings);
  if (avg.entries === 0) return { avg, ready: false };

  const steadiness = incomeSteadiness(avg);
  const spend = spendingAverage(state.transactions, avg.weeks, today);
  const flex = flexPlan(state, avg, { today, everydayMonthly: spend.everyday });
  const plans = flex ? [flex, ...BREAKDOWNS] : BREAKDOWNS;
  const pick = (id) => plans.find((b) => b.id === id);
  const hasSpending = spend.bills + spend.everyday + spend.shopping > 0;
  // One source for debt payments: what you've logged over the same weeks (matches "You spend"),
  // or minimums + extra when nothing's logged yet.
  const paid = debtPaymentSummary(state, { weeks: avg.weeks, today });
  const planOn = (weekly) => {
    const monthly = weekly * WEEKS_PER_MONTH;
    const room = hasSpending ? monthly * (1 - MIN_SAVINGS_SHARE) - spend.bills - spend.everyday : Infinity;
    return { planWeekly: weekly, planMonthly: monthly, health: debtHealth(monthly, state.debts, state.settings, { room, outerIncome: avg.monthly, paid }) };
  };
  let base = planOn(avg.weekly * (1 - steadiness.cushion));

  const recommended = flex
    ? { id: FLEX_ID, reason: flex.reasons[0] }
    : recommendPlan({ planMonthly: base.planMonthly, spend, steadiness, health: base.health });
  const chosen = pick(planId) ?? pick(chosenPlanId(state.settings, recommended.id)) ?? pick(recommended.id);
  // The Flexible plan has its own income to plan on; it already moves with slow weeks.
  if (chosen.flexible) base = planOn(chosen.income);
  const { planWeekly, planMonthly, health } = base;
  const top = chosen.flexible ? 0 : paid.minimums;
  const week = splitFor(planWeekly, chosen.shares, top / WEEKS_PER_MONTH);
  const month = splitFor(planMonthly, chosen.shares, top);
  const planText = chosen.flexible
    ? `This plans on ${usd(planWeekly)} a week: your average of ${usd(avg.weekly)} over the last ${avg.weeks} week${avg.weeks === 1 ? '' : 's'}${Math.abs(planWeekly - avg.weekly) >= 1 ? `, nudged by your last two (${usd(flex.recent)} a week)` : ''}.`
    : planOnText(avg, steadiness, planWeekly, `${avg.weeks} week${avg.weeks === 1 ? '' : 's'}`);

  const why = [];
  why.push(planText);
  if (hasSpending) {
    why.push(`Over the same weeks you spent about ${usd(spend.bills)} a month on bills and ${usd(spend.everyday)} on day-to-day costs.`);
  }
  if (chosen.flexible) why.push(...flex.reasons, ...flex.uncovered.map((u) => u.text));
  else why.push(recommended.reason);
  if (paid.minimums > 0 && !chosen.flexible) {
    why.push(month.short > 0
      ? `Your debt minimums are ${usd(paid.minimums)} a month, ${usd(month.short)} more than the ${usd(planMonthly)} this plans on, so all of it goes to them first.`
      : `Your debt minimums, ${usd(paid.minimums)} a month, are required, so they come off the top before the rest is split. The Debt row is those minimums plus its ${chosen.shares.debt}% for extra payments.`);
  }
  if (health.hasDebts) {
    why.push(paid.logged
      ? `You’ve paid about ${usd(paid.actual)} a month toward debt over the same weeks${paid.unlogged > 0.5 ? `, plus ${usd(paid.unlogged)} in minimums on debts with no payments logged` : ''} (minimums ${usd(paid.minimums)}${paid.planned > paid.minimums ? `, minimums + extra ${usd(paid.planned)}` : ''}).`
      : `No debt payments logged in these weeks yet, so this uses your minimums + extra, ${usd(paid.planned)} a month. Use Pay on Debt payoff, or pick the debt when you add a Debt Payment.`);
  }
  const ruleText = `10% of planned income is ${usd(planMonthly * DEBT_PAYMENT_LIMIT)}`;
  if (health.limitedByRoom && health.room <= health.maxPayments + 0.005 && health.minimums > 0) {
    why.push(health.room > 0
      ? `Healthy debt payments: up to ${usd(health.maxPayments)} a month. After bills, day-to-day and 5% savings only ${usd(health.room)} is left, but your minimums are due either way (${ruleText}).`
      : `Healthy debt payments: up to ${usd(health.maxPayments)} a month (${ruleText}). Bills and day-to-day already use more than you bring in, so cutting those is what frees up room for debt.`);
  } else if (health.limitedByRoom) {
    why.push(`Healthy debt payments: up to ${usd(health.maxPayments)} a month, which is what’s left after bills, day-to-day and 5% savings (${ruleText}).`);
  } else {
    why.push(`Healthy debt payments: up to ${usd(health.maxPayments)} a month (10% of planned income). Healthy total owed: up to ${usd(health.maxBalance)}.`);
  }

  const byCategory = categoryAverage(state.transactions, avg.weeks, today);
  // What actually happened each month on average, income first, then where it went.
  // Logged payments, plus the minimums of debts with nothing logged (see debtPaymentSummary).
  const debtOut = paid.monthly;
  const overview = {
    income: avg.monthly,
    bills: spend.bills,
    everyday: spend.everyday,
    shopping: spend.shopping,
    savings: spend.savings,
    debt: debtOut,
    debtLogged: paid.logged,
  };
  overview.left = overview.income - overview.bills - overview.everyday - overview.shopping - overview.savings - overview.debt;

  return {
    ready: true,
    avg,
    planOnText: planText,
    recommendedReason: recommended.reason,
    byCategory,
    overview,
    steadiness,
    planWeekly,
    planMonthly,
    spend,
    hasSpending,
    health,
    paid,
    recommendedId: recommended.id,
    plan: chosen,
    plans,
    flex,
    // Debt minimums as a share of the income this plans on, so any amount (one paycheck) can
    // set aside its part of them before it's split. See splitPaycheck.
    minimumsShare: planMonthly > 0 ? Math.min(1, paid.minimums / planMonthly) : 0,
    week,
    month,
    why,
  };
}

/**
 * Split one amount (a paycheck) the same way What you can afford splits your income: its part
 * of the debt minimums comes off the top, then the plan's percentages share out the rest. The
 * Debt row is that part of the minimums plus the Debt percentage. Without logged income there's
 * nothing to scale the minimums by, so it's a plain percentage split.
 * `income` is buildIncomePlan's result. Returns splitWithMinimums' shape.
 */
export function splitPaycheck(amount, shares, income) {
  const share = income?.ready ? income.minimumsShare || 0 : 0;
  return splitFor(amount, shares, amount * share);
}

/**
 * Real progress on debt against the plan. Pure functions.
 *
 *  - debtHistory: one entry per month with each debt's latest balance that month
 *    ({ month: 'YYYY-MM', at: 'YYYY-MM-DD', total, byDebt: { id: balance } }). Updated whenever
 *    the data changes, so past months keep the balance they ended on.
 *  - debtPlan: what the payoff plan expected when it started: the debts in it, the starting
 *    total, and the projected total at the end of each month. Made automatically, and made again
 *    from today whenever debts are added or removed or the extra payment or strategy changes
 *    (syncDebtPlan), so it always covers the debts you have now.
 *
 * Progress compares what's owed now on the plan's debts with what the plan expected by today.
 */
import { simulatePayoff } from './debtCalc.js';
import { debtBudget } from './insights.js';

const KEEP_MONTHS = 120;
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthOf = (d) => isoDay(d).slice(0, 7);

/** 'YYYY-MM' plus n months. */
export function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return monthOf(d);
}

const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return isoDay(new Date(y, m, 0));
};
const dayNum = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000;

/** Keep this month's entry in debtHistory up to date. Returns the same state when nothing changed. */
export function recordDebtHistory(state, today = new Date()) {
  const debts = state.debts || [];
  const history = Array.isArray(state.debtHistory) ? state.debtHistory : [];
  if (!debts.length && !history.length) return state;
  const byDebt = {};
  for (const d of debts) byDebt[d.id] = round(parseFloat(d.balance));
  const total = round(Object.values(byDebt).reduce((s, v) => s + v, 0));
  const month = monthOf(today);
  const current = history.find((h) => h.month === month);
  if (current && current.total === total && sameBalances(current.byDebt, byDebt)) return state;
  const entry = { month, at: isoDay(today), total, byDebt };
  const rest = history.filter((h) => h.month !== month);
  const next = [...rest, entry].sort((a, b) => (a.month < b.month ? -1 : 1)).slice(-KEEP_MONTHS);
  return { ...state, debtHistory: next };
}

function sameBalances(a = {}, b = {}) {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** A new plan from today's debts, monthly amount and strategy, or null if there's nothing to plan. */
export function makeDebtPlan(state, today = new Date()) {
  const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0);
  const budget = debtBudget(state.settings, debts);
  if (!debts.length || !(budget > 0)) return null;
  const strategy = state.settings?.debtStrategy;
  const sim = simulatePayoff(debts, budget, strategy);
  if (!sim) return null;
  const startMonth = monthOf(today);
  return {
    startedAt: isoDay(today),
    startMonth,
    startTotal: round(debts.reduce((s, d) => s + parseFloat(d.balance), 0)),
    budget: round(budget),
    extra: round(parseFloat(state.settings?.extraDebtPayment) || 0),
    strategy,
    debtIds: debts.map((d) => d.id),
    // Sim month m is the balance after the payments in month startMonth + (m - 1).
    points: sim.months.slice(0, KEEP_MONTHS).map((m, i) => ({ month: addMonths(startMonth, i), total: m.totalBalance })),
  };
}

/** Make the first plan when there's enough to make one. Returns the same state otherwise. */
export function ensureDebtPlan(state, today = new Date()) {
  if (state.debtPlan) return state;
  const plan = makeDebtPlan(state, today);
  return plan ? { ...state, debtPlan: plan } : state;
}

/**
 * Keeps the plan in step with your debts: it's made again from today whenever a debt is added
 * or deleted, or the extra payment or strategy changes. Paying debts down doesn't remake it,
 * because that's the progress it measures. Returns the same state when nothing needs to change.
 */
export function syncDebtPlan(state, today = new Date()) {
  const plan = state.debtPlan;
  if (!plan) return ensureDebtPlan(state, today);
  if (!planIsStale(state, plan)) return state;
  const next = makeDebtPlan(state, today);
  return next ? { ...state, debtPlan: next } : { ...state, debtPlan: null };
}

/** True when the plan no longer covers the same debts, extra payment or strategy as today. */
export function planIsStale(state, plan = state.debtPlan) {
  if (!plan) return false;
  const debts = state.debts || [];
  const ids = new Set(plan.debtIds || []);
  const exists = new Set(debts.map((d) => d.id));
  const added = debts.some((d) => !ids.has(d.id) && parseFloat(d.balance) > 0);
  const removed = [...ids].some((id) => !exists.has(id));
  const extra = round(parseFloat(state.settings?.extraDebtPayment) || 0);
  const extraChanged = plan.extra != null && plan.extra !== extra;
  const strategyChanged = (plan.strategy || null) !== (state.settings?.debtStrategy || null);
  return added || removed || extraChanged || strategyChanged;
}

/** What the plan expected the plan's debts to total on `day` (YYYY-MM-DD), straight-line within a month. */
export function expectedOn(plan, day) {
  if (!plan?.points?.length) return null;
  const anchors = [{ day: plan.startedAt, total: plan.startTotal }, ...plan.points.map((p) => ({ day: lastDay(p.month), total: p.total }))];
  if (day <= anchors[0].day) return plan.startTotal;
  for (let i = 1; i < anchors.length; i++) {
    if (day <= anchors[i].day) {
      const a = anchors[i - 1];
      const b = anchors[i];
      const span = dayNum(b.day) - dayNum(a.day);
      const f = span > 0 ? (dayNum(day) - dayNum(a.day)) / span : 1;
      return round(a.total + (b.total - a.total) * f);
    }
  }
  return 0;
}

/**
 * How today compares with the plan.
 * Returns null without a plan, otherwise
 * { status: 'ahead'|'on-track'|'behind', actual, expected, diff (expected − actual, positive is
 *   ahead), monthsAhead (negative is behind), finishPlanned, chart: [{ month, plan, actual }] }.
 */
export function debtProgress(state, today = new Date()) {
  const plan = state.debtPlan;
  if (!plan?.points?.length) return null;
  const ids = new Set(plan.debtIds || []);
  const day = isoDay(today);
  const actual = round((state.debts || []).filter((d) => ids.has(d.id)).reduce((s, d) => s + (parseFloat(d.balance) || 0), 0));
  const expected = expectedOn(plan, day);
  const diff = round(expected - actual);
  const tolerance = Math.max(25, plan.startTotal * 0.01);
  const status = diff > tolerance ? 'ahead' : diff < -tolerance ? 'behind' : 'on-track';

  // Months ahead or behind: where on the plan's path today's balance sits.
  const nowIdx = plan.points.findIndex((p) => p.month >= monthOf(today));
  const hitIdx = plan.points.findIndex((p) => p.total <= actual + 0.005);
  let monthsAhead = nowIdx >= 0 && hitIdx >= 0 ? hitIdx - nowIdx : 0;
  if (status === 'on-track' || (status === 'ahead') !== (monthsAhead > 0)) monthsAhead = 0;

  // The chart: the plan's path, and each month's actual balance on the same debts.
  const history = new Map((state.debtHistory || []).map((h) => [h.month, h]));
  const sumIds = (byDebt = {}) => round(Object.entries(byDebt).filter(([id]) => ids.has(id)).reduce((s, [, v]) => s + v, 0));
  const thisMonth = monthOf(today);
  const lastPlanMonth = plan.points[plan.points.length - 1].month;
  const chart = [];
  for (let m = plan.startMonth; m <= lastPlanMonth; m = addMonths(m, 1)) {
    const p = plan.points.find((x) => x.month === m);
    const h = history.get(m);
    chart.push({
      month: m,
      // This month's plan point is where the plan expects you today, so a fresh plan starts
      // from what you owe now instead of from the end of the month.
      plan: m === thisMonth ? expected : p ? p.total : null,
      actual: m === thisMonth ? actual : m < thisMonth && h ? sumIds(h.byDebt) : null,
    });
    if (chart.length > KEEP_MONTHS) break;
  }

  return {
    status,
    actual,
    expected,
    diff,
    monthsAhead,
    // Same convention as the payoff summary: debt-free by the start of the month after the last payment.
    finishPlanned: addMonths(lastPlanMonth, 1),
    startedAt: plan.startedAt,
    startTotal: plan.startTotal,
    budget: plan.budget,
    strategy: plan.strategy,
    chart,
  };
}

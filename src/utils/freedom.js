import { addDays, addMonths, toISODate, nextOccurrence } from './formatters.js';
import { countedIncome } from './incomeSource.js';
import { buildIncomePlan, SPEND_GROUP } from './incomePlan.js';
import { debtBudget } from './insights.js';
import { simulatePayoff, getPriorityOrder, aprOn, hasPromo, STRATEGIES } from './debtCalc.js';
import { debtPaidStats, isDebtPayment } from './debtLink.js';
import { findCategoryFixes } from './categorySuggest.js';

/**
 * Getting debt-free, day to day: seven tools that all read the same numbers as the rest of the
 * app (buildIncomePlan for income, spending and the plan split; debtBudget/simulatePayoff for the
 * payoff; countedIncome for what counts as income). Nothing here keeps its own copy of income,
 * minimums or the plan.
 *
 *  1. safeToSpend      one number for today: money you have (or the plan's spending money),
 *                      less bills due before payday and what the plan sets aside, per day.
 *  2. cashForecast     day by day until payday: warns before a bill would take you below $0.
 *  3. starterFund      a small emergency buffer to fill before extra debt payments.
 *  4. windfallWhatIf   a refund or bonus put on a debt: how much sooner and how much interest saved.
 *  5. lowerRateFinder  debts that could move to a 0% transfer, a lower rate or a hardship plan,
 *                      with a short script for the call.
 *  6. checkInStatus    the weekly 5-minute check-in: what to review, confirm and celebrate.
 *  7. cardUtilization  how much of each card's limit is used, and which to pay down first for
 *                      your credit score.
 */

const DAY = 86400000;
const num = (v) => parseFloat(v) || 0;
const iso = (d) => (typeof d === 'string' ? d : toISODate(d));
const dateOf = (s) => new Date(`${s}T00:00:00`);
export const daysBetween = (a, b) => Math.round((dateOf(b) - dateOf(a)) / DAY);
const round2 = (n) => Math.round(n * 100) / 100;
const WEEKS_PER_MONTH = 52 / 12;

// ── Payday ──────────────────────────────────────────────────────────────────────

const CADENCES = [
  { days: 7, label: 'weekly' },
  { days: 14, label: 'every two weeks' },
  { days: 15, label: 'twice a month' },
  { days: 30, label: 'monthly' },
];

/** Snap a typical gap between paydays to the nearest common pay schedule. */
function snapCadence(gap) {
  if (gap <= 10) return CADENCES[0];
  if (gap <= 14.5) return CADENCES[1];
  if (gap <= 20) return CADENCES[2];
  return CADENCES[3];
}

const stepFrom = (date, cadence) => (cadence.days === 30 ? addMonths(date, 1) : addDays(date, cadence.days));

/**
 * When the next paycheck is due and about how much it is.
 * A recurring income item wins (you told us). Otherwise it's read from the income you log: the
 * usual gap between paydays (entries a couple of days apart count as one payday), stepped on from
 * the last one. The amount is the plan's cushioned income for that many days, so a short week
 * doesn't make today's number too generous.
 */
export function nextPayday(state, { today = new Date(), income } = {}) {
  const todayIso = iso(today);
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const recurring = (state?.recurringItems || [])
    .filter((r) => r.isActive && r.type === 'income' && r.nextDate)
    .map((r) => {
      let d = r.nextDate;
      for (let i = 0; i < 60 && d <= todayIso; i++) d = nextOccurrence({ ...r, nextDate: d });
      return { ...r, next: d };
    })
    .sort((a, b) => a.next.localeCompare(b.next));
  if (recurring.length) {
    const r = recurring[0];
    const cadence = CADENCES.find((c) => c.label === { weekly: 'weekly', biweekly: 'every two weeks', monthly: 'monthly' }[r.frequency]) ?? CADENCES[3];
    return { date: r.next, days: daysBetween(todayIso, r.next), amount: num(r.amount), cadence, source: 'recurring', name: r.name };
  }

  const since = addDays(todayIso, -91);
  const dates = [...new Set(countedIncome(state?.transactions || [], state?.settings)
    .filter((t) => t.date && t.date >= since && t.date <= todayIso && (t.amount || 0) > 0)
    .map((t) => t.date))].sort();
  if (!dates.length) return null;
  // Entries within 2 days of each other are one payday (two jobs, a tip a day later).
  const paydays = [];
  for (const d of dates) {
    if (!paydays.length || daysBetween(paydays[paydays.length - 1], d) > 2) paydays.push(d);
    else paydays[paydays.length - 1] = d;
  }
  const gaps = paydays.slice(1).map((d, i) => daysBetween(paydays[i], d)).sort((a, b) => a - b);
  const cadence = gaps.length ? snapCadence(gaps[Math.floor(gaps.length / 2)]) : CADENCES[0];
  const last = paydays[paydays.length - 1];
  let next = stepFrom(last, cadence);
  for (let i = 0; i < 60 && next <= todayIso; i++) next = stepFrom(next, cadence);
  const perDay = plan?.ready ? plan.planWeekly / 7 : 0;
  return {
    date: next,
    days: daysBetween(todayIso, next),
    amount: cadence.days === 30 && plan?.ready ? plan.planMonthly : perDay * cadence.days,
    cadence,
    source: gaps.length ? 'pattern' : 'guess',
    last,
    // Nothing logged for over two pay periods: we're guessing.
    late: daysBetween(last, todayIso) > cadence.days * 2,
  };
}

// ── Bills due ───────────────────────────────────────────────────────────────────

/**
 * Every bill, subscription and debt minimum due from `from` to `to` (inclusive), soonest first.
 * A recurring bill that's past due and not marked paid counts as due today. A debt minimum
 * already met this month (linked payments) is left out, as are debts paid by a recurring item
 * (that item is the bill). Same rules as reminders.js.
 */
export function billsBetween(state, from, to) {
  const out = [];
  for (const r of state?.recurringItems || []) {
    if (!r.isActive || r.type === 'income' || !r.nextDate) continue;
    const kind = r.debtId ? 'debt' : r.type === 'subscription' ? 'subscription' : 'bill';
    let d = r.nextDate;
    // Not marked paid and already past: due now (once, however many periods it's behind).
    if (d < from) {
      out.push({ id: `${r.id}-${d}`, date: from, name: r.name, amount: num(r.amount), kind, late: true, recurringId: r.id, debtId: r.debtId });
      for (let i = 0; i < 400 && d < from; i++) d = nextOccurrence({ ...r, nextDate: d });
    }
    for (let i = 0; i < 120 && d <= to; i++) {
      out.push({ id: `${r.id}-${d}`, date: d, name: r.name, amount: num(r.amount), kind, recurringId: r.id, debtId: r.debtId });
      d = nextOccurrence({ ...r, nextDate: d });
    }
  }
  const billed = new Set((state?.recurringItems || []).filter((r) => r.isActive && r.debtId).map((r) => r.debtId));
  const fromDate = dateOf(from);
  for (const debt of state?.debts || []) {
    const day = parseInt(debt.dueDay, 10);
    if (!day || num(debt.balance) <= 0 || billed.has(debt.id)) continue;
    const amount = Math.min(num(debt.minPayment), num(debt.balance));
    if (amount <= 0) continue;
    for (let m = 0; m < 3; m++) {
      const y = fromDate.getFullYear();
      const mi = fromDate.getMonth() + m;
      const last = new Date(y, mi + 1, 0).getDate();
      const d = toISODate(new Date(y, mi, Math.min(day, last)));
      if (d < from || d > to) continue;
      if (m === 0 && debtPaidStats(debt, state.transactions, fromDate).minMet) continue;
      out.push({ id: `debt-${debt.id}-${d}`, date: d, name: debt.name, amount, kind: 'debt', debtId: debt.id });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

// ── Money on hand ───────────────────────────────────────────────────────────────

/**
 * What you have right now.
 *  - typed: the amount you said you had (Settings → or the Safe to spend card), moved on by
 *    everything logged since: income that counts in, spending out.
 *  - bank: the available balance of connected checking accounts (savings left out: that's a cushion).
 * null when neither is known.
 */
export function moneyOnHand(state, { today = new Date() } = {}) {
  const todayIso = iso(today);
  const typed = state?.settings?.onHand;
  if (typed && Number.isFinite(Number(typed.amount)) && typed.at) {
    const counted = new Set(countedIncome(state.transactions || [], state.settings).map((t) => t.id));
    let amount = Number(typed.amount);
    let moves = 0;
    for (const t of state.transactions || []) {
      if (!t.date || t.date <= typed.at || t.date > todayIso) continue;
      if (t.type === 'income' && counted.has(t.id)) { amount += t.amount || 0; moves++; }
      else if (t.type === 'expense') { amount -= t.amount || 0; moves++; }
    }
    return { amount: round2(amount), source: 'typed', at: typed.at, typed: Number(typed.amount), moves };
  }
  const accounts = (state?.bankLinks || []).flatMap((l) => (l.accounts || []).map((a) => ({ ...a, lastSync: l.lastSync })))
    .filter((a) => a.type === 'depository' && a.subtype !== 'savings' && a.subtype !== 'cd' && a.subtype !== 'money market');
  const withMoney = accounts.filter((a) => Number.isFinite(a.available) || Number.isFinite(a.balance));
  if (!withMoney.length) return null;
  const amount = withMoney.reduce((s, a) => s + (Number.isFinite(a.available) ? a.available : a.balance), 0);
  const lastSync = Math.max(...withMoney.map((a) => a.lastSync || 0));
  return { amount: round2(amount), source: 'bank', accounts: withMoney.length, at: lastSync ? toISODate(new Date(lastSync)) : null };
}

// ── The plan's set-asides ───────────────────────────────────────────────────────

/** The plan's parts for a number of days (week parts × days / 7). */
function partsFor(income, days) {
  if (!income?.ready) return null;
  const get = (id) => income.week.parts.find((p) => p.id === id) || { amount: 0, required: 0 };
  const scale = days / 7;
  const debt = get('debt');
  return {
    spending: (get('everyday').amount + get('shopping').amount) * scale,
    // Minimums are already in the bills before payday, so only the extra share is held here.
    debtExtra: Math.max(0, debt.amount - (debt.required || 0)) * scale,
    savings: get('savings').amount * scale,
  };
}

/** Spending on day-to-day and shopping (the plan's spending money) between two dates. */
function spendingBetween(transactions, from, to) {
  let total = 0;
  for (const t of transactions || []) {
    if (t.type !== 'expense' || !t.date || t.date < from || t.date > to || isDebtPayment(t)) continue;
    const g = SPEND_GROUP[t.category] ?? 'everyday';
    if (g === 'everyday' || g === 'shopping') total += t.amount || 0;
  }
  return total;
}

// ── 3. Starter emergency fund ───────────────────────────────────────────────────

export const STARTER_MIN = 500;
export const STARTER_MAX = 2000;
export const STARTER_DEFAULT = 1000;

/** The starter fund is a savings goal marked `starter: true`. */
export const starterGoalOf = (state) => (state?.savingsGoals || []).find((g) => g.starter) ?? null;

/**
 * A small buffer so a flat tyre doesn't go on a card: about two weeks of your bills and
 * day-to-day costs, between $500 and $2,000 ($1,000 until there's spending to go on).
 * While it isn't full (and "fill it first" is on), the plan's extra-for-debt goes here instead.
 */
export function starterFund(state, { income, today = new Date() } = {}) {
  const plan = income ?? buildIncomePlan(state, { today });
  const goal = starterGoalOf(state);
  const essentials = plan?.ready && plan.hasSpending ? plan.spend.bills + plan.spend.everyday : 0;
  const suggested = essentials > 0
    ? Math.min(STARTER_MAX, Math.max(STARTER_MIN, Math.ceil(essentials / 2 / 50) * 50))
    : STARTER_DEFAULT;
  const target = goal ? num(goal.targetAmount) : suggested;
  const saved = goal ? num(goal.currentAmount) : 0;
  const gap = Math.max(0, target - saved);
  const full = Boolean(goal) && gap <= 0.005;
  const first = state?.settings?.starterFirst !== false;
  const extra = num(state?.settings?.extraDebtPayment);
  const monthlySavings = plan?.ready ? (plan.month.parts.find((p) => p.id === 'savings')?.amount || 0) : 0;
  const perMonth = (first ? extra : 0) + monthlySavings;
  const monthsToFill = gap > 0 && perMonth > 0 ? Math.ceil(gap / perMonth) : null;

  // What pausing the extra costs on the payoff date, so the trade is visible.
  let delay = null;
  if (goal && !full && first && extra > 0 && monthsToFill) {
    const active = (state.debts || []).filter((d) => num(d.balance) > 0);
    const strategy = state.settings?.debtStrategy || STRATEGIES.AVALANCHE;
    const withExtra = simulatePayoff(active, debtBudget(state.settings, state.debts), strategy);
    const without = simulatePayoff(active, debtBudget({ ...state.settings, extraDebtPayment: 0 }, state.debts), strategy);
    if (withExtra && without && !withExtra.neverEnds) {
      // Paused for monthsToFill months, then back on: roughly that share of the gap between the two.
      const fullGap = Math.max(0, (without.neverEnds ? withExtra.payoffMonths + monthsToFill : without.payoffMonths) - withExtra.payoffMonths);
      delay = Math.min(monthsToFill, fullGap);
    }
  }

  return {
    goal, target, saved, gap, full, suggested,
    pct: target > 0 ? Math.min(100, (saved / target) * 100) : 0,
    essentials,
    why: essentials > 0
      ? `About two weeks of your bills and day-to-day costs ($${Math.round(essentials).toLocaleString('en-US')} a month), kept between $${STARTER_MIN} and $${STARTER_MAX.toLocaleString('en-US')}.`
      : `A common starting point until there’s spending logged to size it from.`,
    first,
    // True while extra debt payments should wait for the fund.
    holdingExtra: Boolean(goal) && !full && first && extra > 0,
    extra,
    perMonth,
    monthsToFill,
    delayMonths: delay,
  };
}

// ── 1. Safe to spend today ──────────────────────────────────────────────────────

/**
 * One number for today. Worked out two ways and the lower one wins:
 *  - from your money: what you have, less every bill and minimum due before payday, less what
 *    the plan sets aside from this paycheck (extra for debt, or the starter fund, and savings),
 *    spread over the days until payday;
 *  - from your plan: the plan's day-to-day + shopping money for this pay period, less what you've
 *    spent on them since payday, spread over the same days.
 * With only one of them known, that one is used.
 */
export function safeToSpend(state, { today = new Date(), income, payday, onHand, starter } = {}) {
  const todayIso = iso(today);
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const pay = payday !== undefined ? payday : nextPayday(state, { today: todayIso, income: plan });
  const cash = onHand !== undefined ? onHand : moneyOnHand(state, { today: todayIso });
  if (!pay && !cash) return { status: 'none', reason: plan?.ready ? 'no-payday' : 'no-income' };

  const days = Math.max(1, pay ? pay.days : 7);
  const until = pay ? addDays(pay.date, -1) : addDays(todayIso, 6);
  const bills = billsBetween(state, todayIso, until);
  const billsTotal = bills.reduce((s, b) => s + b.amount, 0);
  const periodDays = pay?.cadence?.days ?? 7;
  const parts = partsFor(plan, periodDays);
  const fund = starter ?? starterFund(state, { income: plan, today: dateOf(todayIso) });

  let fromMoney = null;
  if (cash) {
    const hold = parts ? parts.debtExtra + parts.savings : 0;
    const free = cash.amount - billsTotal - hold;
    fromMoney = {
      total: free,
      perDay: free / days,
      lines: [
        { label: cash.source === 'bank' ? 'In your bank' : 'Money you have', amount: cash.amount },
        ...(billsTotal > 0 ? [{ label: `${bills.length} bill${bills.length === 1 ? '' : 's'} before payday`, amount: -billsTotal }] : []),
        ...(parts && parts.debtExtra > 0.5 ? [{ label: fund.holdingExtra ? 'Starter fund (instead of extra debt)' : 'Extra for debt (your plan)', amount: -parts.debtExtra }] : []),
        ...(parts && parts.savings > 0.5 ? [{ label: 'Savings (your plan)', amount: -parts.savings }] : []),
      ],
    };
  }

  let fromPlan = null;
  if (parts && pay) {
    const start = addDays(pay.date, -periodDays);
    const spent = spendingBetween(state.transactions, start, todayIso);
    const left = parts.spending - spent;
    fromPlan = {
      total: left,
      perDay: left / days,
      spent,
      allowance: parts.spending,
      lines: [
        { label: `Spending money this ${pay.cadence.days === 7 ? 'week' : 'pay period'} (your plan)`, amount: parts.spending },
        ...(spent > 0 ? [{ label: 'Spent on day-to-day and shopping since payday', amount: -spent }] : []),
      ],
    };
  }

  const pick = fromMoney && fromPlan ? (fromMoney.perDay <= fromPlan.perDay ? 'money' : 'plan') : fromMoney ? 'money' : 'plan';
  const chosen = pick === 'money' ? fromMoney : fromPlan;
  if (!chosen) return { status: 'none', reason: 'no-income' };
  const perDay = chosen.perDay;
  const status = perDay < -0.5 ? 'over' : perDay < 5 ? 'tight' : 'ok';
  return {
    status,
    perDay: Math.max(0, perDay),
    raw: perDay,
    total: chosen.total,
    days,
    payday: pay,
    basis: pick,
    lines: chosen.lines,
    other: pick === 'money' ? fromPlan : fromMoney,
    fromMoney,
    fromPlan,
    bills,
    billsTotal,
    onHand: cash,
  };
}

// ── 2. Cash-flow forecast ───────────────────────────────────────────────────────

/**
 * Your balance day by day from today: bills and minimums come out on their due dates, your usual
 * day-to-day spending a little each day, and the expected paycheck goes in on payday. Runs to the
 * payday after next (at least two weeks, at most five) so a bill just after payday is seen too.
 * `warning` is the first bill that would take you below $0, with how short you'd be.
 */
export function cashForecast(state, { today = new Date(), income, payday, onHand } = {}) {
  const todayIso = iso(today);
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const pay = payday !== undefined ? payday : nextPayday(state, { today: todayIso, income: plan });
  const cash = onHand !== undefined ? onHand : moneyOnHand(state, { today: todayIso });
  if (!cash) return { ready: false, reason: 'no-balance', payday: pay };

  const cadenceDays = pay?.cadence?.days ?? 30;
  const secondPay = pay ? stepFrom(pay.date, pay.cadence) : null;
  const span = Math.min(35, Math.max(14, secondPay ? daysBetween(todayIso, secondPay) : 14));
  const end = addDays(todayIso, span);
  const bills = billsBetween(state, todayIso, end);
  // Usual spending outside bills: day-to-day + shopping, per day.
  const daily = plan?.ready ? (plan.spend.everyday + plan.spend.shopping) / (WEEKS_PER_MONTH * 7) : 0;
  const paydays = new Set();
  if (pay) for (let d = pay.date; d <= end; d = stepFrom(d, pay.cadence)) paydays.add(d);

  const days = [];
  let balance = cash.amount;
  let low = { date: todayIso, balance };
  let warning = null;
  for (let i = 0; i <= span; i++) {
    const date = addDays(todayIso, i);
    const due = bills.filter((b) => b.date === date);
    const paid = paydays.has(date) ? (pay.amount || 0) : 0;
    // Pay lands first, then the day's bills, then a day of ordinary spending.
    balance += paid;
    for (const b of due) {
      balance -= b.amount;
      if (!warning && balance < -0.005) warning = { date, bill: b, short: -balance, days: i };
    }
    if (i > 0) balance -= daily;
    if (!warning && balance < -0.005 && i > 0) warning = { date, bill: null, short: -balance, days: i };
    days.push({ date, balance: round2(balance), bills: due, income: paid });
    if (balance < low.balance) low = { date, balance: round2(balance) };
  }
  return {
    ready: true,
    start: cash.amount,
    onHand: cash,
    days,
    low,
    warning,
    daily,
    payday: pay,
    paydays: [...paydays],
    end,
    cadenceDays,
    billsTotal: bills.reduce((s, b) => s + b.amount, 0),
  };
}

// ── 4. Windfall what-if ─────────────────────────────────────────────────────────

/**
 * A lump sum (a tax refund, a bonus) put on your debts today. With `debtId` it all goes on that
 * debt (anything over its balance goes to the next one in your plan's order); without, it follows
 * your plan's order. Compares your payoff with and without it, on the same monthly payment.
 */
export function windfallWhatIf(state, amount, { debtId, today = new Date() } = {}) {
  const lump = Math.max(0, num(amount));
  const active = (state?.debts || []).filter((d) => num(d.balance) > 0);
  if (!active.length || lump <= 0) return null;
  const strategy = state.settings?.debtStrategy || STRATEGIES.AVALANCHE;
  const budget = debtBudget(state.settings, state.debts);
  const base = simulatePayoff(active, budget, strategy);
  if (!base) return null;

  const order = getPriorityOrder(active.map((d) => ({ ...d, balance: num(d.balance), apr: num(aprOn(d, today)), minPayment: num(d.minPayment) })), strategy).map((d) => d.id);
  if (debtId && order.includes(debtId)) {
    order.splice(order.indexOf(debtId), 1);
    order.unshift(debtId);
  }
  let left = lump;
  const applied = [];
  const after = active.map((d) => ({ ...d }));
  for (const id of order) {
    if (left <= 0.005) break;
    const d = after.find((x) => x.id === id);
    const put = Math.min(left, num(d.balance));
    if (put <= 0) continue;
    d.balance = round2(num(d.balance) - put);
    left = round2(left - put);
    applied.push({ id, name: d.name, amount: round2(put), clears: d.balance <= 0.005 });
  }
  const remaining = after.filter((d) => num(d.balance) > 0.005);
  // The same monthly amount keeps going to what's left (minimums of cleared debts roll over).
  const better = remaining.length ? simulatePayoff(remaining, budget, strategy) : { payoffMonths: 0, totalInterest: 0, payoffDate: null, neverEnds: false };
  if (!better) return null;
  return {
    amount: lump,
    applied,
    leftover: left,
    base: { months: base.payoffMonths, interest: base.totalInterest, date: base.payoffDate, neverEnds: base.neverEnds },
    after: { months: better.payoffMonths, interest: better.totalInterest, date: better.payoffDate, neverEnds: better.neverEnds },
    monthsSooner: base.neverEnds ? null : Math.max(0, base.payoffMonths - better.payoffMonths),
    interestSaved: Math.max(0, Math.round(base.totalInterest - better.totalInterest)),
    debtFree: remaining.length === 0,
  };
}

// ── 5. Lower-rate finder ────────────────────────────────────────────────────────

const CARD_WORDS = /\b(card|visa|master ?card|amex|american express|discover|capital one|chase|citi|credit)\b/i;
const BNPL_WORDS = /\b(klarna|afterpay|affirm|zip|sezzle|pay ?in ?4)\b/i;

/** 'card' | 'loan' | 'bnpl': what kind of debt this is, from what you picked or what it looks like. */
export function debtKind(debt, state) {
  if (debt?.kind === 'card' || debt?.kind === 'loan' || debt?.kind === 'bnpl') return debt.kind;
  if (debt?.klarnaKey || BNPL_WORDS.test(debt?.name || '')) return 'bnpl';
  const acct = debt?.bankAccountId && (state?.bankLinks || []).flatMap((l) => l.accounts || []).find((a) => a.id === debt.bankAccountId);
  if (acct) return acct.type === 'credit' ? 'card' : 'loan';
  return CARD_WORDS.test(debt?.name || '') ? 'card' : 'loan';
}

export const TRANSFER_FEE = 0.03;      // a typical balance transfer fee: 3% (some are 5%)
export const TRANSFER_MONTHS = 15;     // a typical 0% intro period is 15 to 21 months
export const ASK_FOR_RATE_DROP = 0.25; // cardholders who ask often get their APR cut; assume a quarter off
export const HARDSHIP_APR = 9.9;       // hardship plans often lower the rate to single digits for 6–12 months

/** Interest paid over `months` paying `payment` a month at `apr`. */
export function interestOver(balance, apr, payment, months) {
  let b = num(balance);
  let total = 0;
  const r = num(apr) / 100 / 12;
  for (let i = 0; i < months && b > 0.005; i++) {
    const interest = b * r;
    total += interest;
    b = b + interest - Math.min(b + interest, payment);
  }
  return total;
}

function scriptFor(debt, kind, ideas, stressed) {
  const bal = `$${Math.round(num(debt.balance)).toLocaleString('en-US')}`;
  const apr = `${num(debt.apr).toFixed(2).replace(/\.00$/, '')}%`;
  const lines = [
    `Hi, I’m calling about my ${kind === 'card' ? 'card' : 'account'} ending in ____. I have a ${bal} balance at ${apr} APR and I’m working on paying it off.`,
    `Could you lower my interest rate? I’ve been paying on time and I’d like to stay with you${kind === 'card' ? ', but I’ve seen 0% balance transfer offers elsewhere' : ''}.`,
  ];
  if (stressed) lines.push('If you can’t lower it, do you have a hardship or payment assistance program? Money is tight right now and I want to keep paying.');
  lines.push('What would the new rate be, how long does it last, and does it affect my credit or close the account?');
  lines.push('Thank you. Could you note this on my account and send it to me in writing?');
  return lines.join('\n\n');
}

/**
 * Debts that cost enough in interest to be worth a phone call, with what each option could save
 * over the next year (estimates, clearly labelled as such).
 *  - card ≥ 15% APR and ≥ $500: a 0% balance transfer (after a 3% fee) and asking for a lower rate;
 *  - loan ≥ 12% APR: asking for a lower rate or refinancing;
 *  - any debt ≥ 15% while money is tight (minimums above what's healthy, or more going out than
 *    coming in): a hardship plan;
 *  - a promo rate ending within 90 days: ask to extend it, or move what's left.
 * Pay-in-4 plans are left out (they're interest-free).
 */
export function lowerRateFinder(state, { income, today = new Date() } = {}) {
  const plan = income ?? buildIncomePlan(state, { today });
  const stressed = Boolean(plan?.ready && plan.health?.hasDebts && (!plan.health.paymentsOk || plan.overview.left < 0));
  const out = [];
  for (const d of state?.debts || []) {
    const balance = num(d.balance);
    if (balance <= 0) continue;
    const kind = debtKind(d, state);
    if (kind === 'bnpl') continue;
    const apr = aprOn(d, today);
    const payment = Math.max(num(d.minPayment), balance * 0.02, 25);
    const yearInterest = interestOver(balance, apr, payment, 12);
    const ideas = [];
    const promoEndsIn = hasPromo(d) ? daysBetween(iso(today), d.promoEnd) : null;
    if (promoEndsIn != null && promoEndsIn >= 0 && promoEndsIn <= 90) {
      ideas.push({ id: 'promo', title: 'Promo rate ends soon', detail: `Your ${num(d.promoApr)}% rate ends in ${promoEndsIn} days, then ${num(d.apr)}% applies. Ask to extend it, or move what’s left to a new 0% offer.` });
    }
    if (kind === 'card' && apr >= 15 && balance >= 500) {
      const fee = Math.max(5, balance * TRANSFER_FEE);
      const saved = interestOver(balance, apr, payment, TRANSFER_MONTHS) - fee;
      if (saved > 50) ideas.push({ id: 'transfer', title: '0% balance transfer', saves: Math.round(saved), detail: `Moving $${Math.round(balance).toLocaleString('en-US')} to a card with ${TRANSFER_MONTHS} months at 0% could save about $${Math.round(saved).toLocaleString('en-US')}, after a ${Math.round(TRANSFER_FEE * 100)}% fee of $${Math.round(fee)}. It needs good enough credit to be approved, and the new card’s rate after the intro matters.` });
    }
    if ((kind === 'card' && apr >= 15) || (kind === 'loan' && apr >= 12)) {
      const lower = apr * (1 - ASK_FOR_RATE_DROP);
      const saved = yearInterest - interestOver(balance, lower, payment, 12);
      if (saved > 20) ideas.push({ id: 'ask', title: kind === 'card' ? 'Ask for a lower rate' : 'Ask for a lower rate or refinance', saves: Math.round(saved), detail: `If they cut it from ${apr.toFixed(1)}% to ${lower.toFixed(1)}%, that’s about $${Math.round(saved).toLocaleString('en-US')} less interest this year.` });
    }
    if (stressed && apr >= 15) {
      const saved = yearInterest - interestOver(balance, Math.min(apr, HARDSHIP_APR), payment, 12);
      if (saved > 20) ideas.push({ id: 'hardship', title: 'Hardship plan', saves: Math.round(saved), detail: `Money is tight right now, so ask about a hardship program. At ${HARDSHIP_APR}% for a year you’d pay about $${Math.round(saved).toLocaleString('en-US')} less interest. Some close the card while you’re on it.` });
    }
    if (!ideas.length) continue;
    out.push({
      id: d.id, name: d.name, kind, balance, apr, yearInterest: Math.round(yearInterest),
      best: Math.max(0, ...ideas.map((i) => i.saves || 0)),
      ideas,
      script: scriptFor({ ...d, apr }, kind, ideas, stressed),
    });
  }
  return { debts: out.sort((a, b) => b.best - a.best), stressed };
}

// ── 6. Weekly check-in ──────────────────────────────────────────────────────────

export const CHECK_IN_EVERY = 7;

/**
 * The weekly 5-minute check-in: due when it's been a week (or never done). Lists categories to
 * check, payments from the last week and the next few days to confirm, and progress since the
 * last check-in.
 */
export function checkInStatus(state, { today = new Date(), income } = {}) {
  const todayIso = iso(today);
  const s = state?.settings || {};
  const last = s.lastCheckIn || null;
  const since = last && last < todayIso ? last : addDays(todayIso, -7);
  const daysSince = last ? daysBetween(last, todayIso) : null;
  const due = !last || daysSince >= CHECK_IN_EVERY;

  const fixes = findCategoryFixes(state?.transactions || [], { debts: state?.debts, since: addDays(todayIso, -30) });

  // Bills due since the last check-in and in the next 3 days that aren't marked paid yet.
  const upcomingTo = addDays(todayIso, 3);
  const toConfirm = billsBetween(state, since, upcomingTo)
    .filter((b) => b.recurringId || b.kind === 'debt')
    .filter((b, i, all) => all.findIndex((x) => (x.recurringId || x.debtId) === (b.recurringId || b.debtId)) === i)
    .map((b) => ({ ...b, late: b.late || b.date < todayIso }));

  const totalDebt = (state?.debts || []).reduce((sum, d) => sum + Math.max(0, num(d.balance)), 0);
  const prevDebt = Number.isFinite(s.lastCheckInDebt) ? s.lastCheckInDebt : null;
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const weekSpent = spendingBetween(state?.transactions, addDays(todayIso, -6), todayIso);
  const weekAllowance = plan?.ready ? (partsFor(plan, 7)?.spending ?? 0) : null;
  const paidDebt = (state?.transactions || []).filter((t) => isDebtPayment(t) && t.date >= since && t.date <= todayIso).reduce((sum, t) => sum + (t.amount || 0), 0);
  const streak = last && daysSince != null && daysSince <= CHECK_IN_EVERY + 3 ? (s.checkInStreak || 0) : 0;

  return {
    due, last, daysSince, since,
    nextDue: last ? addDays(last, CHECK_IN_EVERY) : todayIso,
    fixes,
    toConfirm,
    totalDebt,
    debtChange: prevDebt != null ? totalDebt - prevDebt : null,
    paidDebt,
    weekSpent,
    weekAllowance,
    streak,
  };
}

/** The settings to save when a check-in is finished. */
export function completeCheckIn(state, { today = new Date() } = {}) {
  const todayIso = iso(today);
  const s = state?.settings || {};
  const daysSince = s.lastCheckIn ? daysBetween(s.lastCheckIn, todayIso) : null;
  if (daysSince === 0) return { lastCheckIn: todayIso, lastCheckInDebt: s.lastCheckInDebt, checkInStreak: s.checkInStreak || 1 };
  const keep = daysSince != null && daysSince <= CHECK_IN_EVERY + 3;
  return {
    lastCheckIn: todayIso,
    lastCheckInDebt: round2((state?.debts || []).reduce((sum, d) => sum + Math.max(0, num(d.balance)), 0)),
    checkInStreak: keep ? (s.checkInStreak || 0) + 1 : 1,
  };
}

// ── 7. Card utilization ─────────────────────────────────────────────────────────

export const UTIL_STEPS = [0.1, 0.3, 0.5, 0.9];

/** The credit limit of a card: what you entered, or what the bank reports. */
export function cardLimit(debt, state) {
  if (num(debt?.creditLimit) > 0) return num(debt.creditLimit);
  const acct = debt?.bankAccountId && (state?.bankLinks || []).flatMap((l) => l.accounts || []).find((a) => a.id === debt.bankAccountId);
  return acct && num(acct.limit) > 0 ? num(acct.limit) : 0;
}

/**
 * How much of each card's limit you're using, and which to pay down first for your score.
 * Scores look at each card and at all cards together; under 30% is good, under 10% is best, and
 * a card near its limit hurts the most. So the order is: the card with the highest share used
 * first, and for each, what it takes to get under the next step (90%, 50%, 30%, 10%).
 */
export function cardUtilization(state) {
  const cards = [];
  const missing = [];
  for (const d of state?.debts || []) {
    if (debtKind(d, state) !== 'card') continue;
    const limit = cardLimit(d, state);
    const balance = Math.max(0, num(d.balance));
    if (!limit) { if (balance > 0) missing.push({ id: d.id, name: d.name, balance }); continue; }
    const util = balance / limit;
    const step = [...UTIL_STEPS].reverse().find((t) => util > t) ?? null;
    // Paying a little more than the gap, so the statement shows under the line.
    const toStep = step != null ? Math.ceil(balance - step * limit + 1) : 0;
    const under30 = util > 0.3 ? Math.ceil(balance - 0.3 * limit + 1) : 0;
    cards.push({ id: d.id, name: d.name, balance, limit, util, step, toStep, under30, apr: num(d.apr) });
  }
  const totalBalance = cards.reduce((s, c) => s + c.balance, 0);
  const totalLimit = cards.reduce((s, c) => s + c.limit, 0);
  const overall = totalLimit > 0 ? totalBalance / totalLimit : null;
  const order = cards.filter((c) => c.util > 0.1).sort((a, b) => b.util - a.util || a.toStep - b.toStep);
  return {
    cards: cards.sort((a, b) => b.util - a.util),
    missing,
    totalBalance, totalLimit, overall,
    overallTo30: overall != null && overall > 0.3 ? Math.ceil(totalBalance - 0.3 * totalLimit + 1) : 0,
    first: order[0] ?? null,
    order,
  };
}

/** 'great' | 'good' | 'fair' | 'high' | 'maxed' for a share of a limit. */
export function utilLevel(util) {
  if (util == null) return null;
  if (util <= 0.1) return 'great';
  if (util <= 0.3) return 'good';
  if (util <= 0.5) return 'fair';
  if (util <= 0.9) return 'high';
  return 'maxed';
}

// ── Everything at once (one plan, computed once) ────────────────────────────────

export function buildFreedom(state, { today = new Date(), income: given } = {}) {
  const todayIso = iso(today);
  const day = dateOf(todayIso);
  const income = given ?? buildIncomePlan(state, { today: day });
  const payday = nextPayday(state, { today: todayIso, income });
  const onHand = moneyOnHand(state, { today: todayIso });
  const starter = starterFund(state, { income, today: day });
  return {
    income,
    payday,
    onHand,
    starter,
    safe: safeToSpend(state, { today: todayIso, income, payday, onHand, starter }),
    forecast: cashForecast(state, { today: todayIso, income, payday, onHand }),
    lowerRate: lowerRateFinder(state, { income, today: day }),
    checkIn: checkInStatus(state, { today: todayIso, income }),
    utilization: cardUtilization(state),
  };
}

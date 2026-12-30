/**
 * The money assistant: what it knows about you, the answers it can give without the AI, and the
 * changes it suggests (which only happen when you tap Add / Save).
 *
 * One source of truth: every number here comes from the helpers the pages already use
 * (buildFreedom → buildIncomePlan / safeToSpend / nextPayday, simulatePayoff, debtPaymentSummary,
 * getUpcomingReminders, effectiveBudgetLimit). The AI only ever reads these "facts"; it never does
 * its own maths on raw transactions, so its answers match what the app shows.
 */
import { isSpending, isSavingsMove } from './spending.js';
import { todaySpend } from './dailySpend.js';
import { buildFreedom } from './freedom.js';
import { simulatePayoff, aprOn, STRATEGY_LABELS } from './debtCalc.js';
import { debtBudget, buildSnapshot } from './insights.js';
import { cutsForAi } from './cuts.js';
import { findPlace } from './moneyChange.js';
import { debtPaymentSummary, effectiveBudgetLimit, DEBT_CATEGORY } from './debtLink.js';
import { getUpcomingReminders } from './reminders.js';
import { countedIncome } from './incomeSource.js';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from './categoryConfig.js';
import { toISODate, addDays, monthlyEquivalent } from './formatters.js';
import { findMissedBills, unpaidMissed, monthsLabel } from './missedBills.js';
import { debtSchedule } from './debtSchedule.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(num(n) * 100) / 100;
const r0 = (n) => Math.round(num(n));
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : toISODate(d));
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };

export const EXPENSE_NAMES = EXPENSE_CATEGORIES.map((c) => c.name ?? c);
export const INCOME_NAMES = INCOME_CATEGORIES.map((c) => c.name ?? c);
export const FREQUENCIES = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export function money(n, cents = false) {
  const v = num(n);
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return `${v < 0 ? '−' : ''}$${s}`;
}
const cents = (n) => money(n, Math.abs(num(n) % 1) > 0.004);
const shortDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '');

// ── What the assistant knows ────────────────────────────────────────────────────

/**
 * A compact summary of your money for the assistant: totals, debts, bills, budgets and goals.
 * Names and amounts only: no notes, no account numbers, no sync code, no raw transaction list.
 */
/** How many payments a catch-up debt still covers, and for which months. */
function catchUpFacts(state, d, todayIso) {
  const bill = (state.recurringItems || []).find((r) => r.catchUpDebtId === d.id);
  const missed = bill && unpaidMissed(state, bill);
  if (!missed?.count) return {};
  return { catchUpFor: { missedPayments: missed.count, months: monthsLabel(missed.dates), since: missed.dates[0], daysBehind: daysSince(missed.dates[0], todayIso) } };
}

const daysSince = (fromIso, toIso) => Math.max(0, Math.round((new Date(`${toIso}T12:00:00`) - new Date(`${fromIso}T12:00:00`)) / 86400000));

export function buildAssistantFacts(state, { today = new Date(), page } = {}) {
  const todayIso = iso(today);
  const day = new Date(`${todayIso}T12:00:00`);
  const ym = todayIso.slice(0, 7);
  const freedom = safely(() => buildFreedom(state, { today: todayIso }));
  const plan = freedom?.income;

  // This month so far, the same way Today counts it.
  const counted = new Set(safely(() => countedIncome(state.transactions || [], state.settings).map((t) => t.id), []));
  let monthIn = 0;
  let monthOut = 0;
  let monthSaved = 0;
  const spentBy = {};
  for (const t of state.transactions || []) {
    if (!t.date?.startsWith(ym)) continue;
    if (t.type === 'income' && counted.has(t.id)) monthIn += t.amount || 0;
    if (t.type === 'expense' && !t.pastRecord) {
      if (isSavingsMove(t)) monthSaved += t.amount || 0;
      else monthOut += t.amount || 0;
      const c = isSavingsMove(t) ? 'Savings' : t.category || 'Other';
      spentBy[c] = (spentBy[c] || 0) + (t.amount || 0);
    }
  }
  const daysInMonth = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();

  // Debts and the payoff plan.
  const active = (state.debts || []).filter((d) => num(d.balance) > 0);
  const strategy = state.settings?.debtStrategy || 'avalanche';
  const budget = safely(() => debtBudget(state.settings, state.debts), 0);
  const sim = active.length ? safely(() => simulatePayoff(active, budget, strategy)) : null;
  const pays = safely(() => debtPaymentSummary(state, { today: day }));

  const safe = freedom?.safe && freedom.safe.status !== 'none' ? freedom.safe : null;
  const snapshot = safely(() => buildSnapshot(state, day));
  const now = safe ? safely(() => todaySpend(state, { today: todayIso })) : null;

  return {
    today: todayIso,
    weekday: day.toLocaleDateString('en-US', { weekday: 'long' }),
    page: page || null,
    month: {
      name: day.toLocaleDateString('en-US', { month: 'long' }),
      in: r2(monthIn), out: r2(monthOut), saved: r2(monthSaved), left: r2(monthIn - monthOut - monthSaved),
      daysLeft: daysInMonth - day.getDate() + 1,
    },
    income: plan?.ready ? {
      monthly: r0(plan.overview.income),
      bills: r0(plan.overview.bills),
      everyday: r0(plan.overview.everyday),
      shopping: r0(plan.overview.shopping),
      savings: r0(plan.overview.savings),
      debt: r0(plan.overview.debt),
      leftEachMonth: r0(plan.overview.left),
    } : null,
    // The day's limit, its total and label are from before today's spending, as on Today.
    safeToSpend: safe && now ? {
      todayLimit: now.limit,
      spentToday: now.spent,
      leftToday: now.left,
      total: r2(now.safe.total),
      days: now.safe.days,
      label: now.safe.label,
      status: safe.status,
      essentialsOnly: Boolean(now.safe.essentialsOnly),
      billsBeforePayday: r2(safe.billsTotal),
      shortBy: safe.short ? r2(safe.short.gap) : 0,
    } : null,
    payday: freedom?.payday ? { date: freedom.payday.date, inDays: freedom.payday.days, amount: r0(freedom.payday.amount) } : null,
    onHand: freedom?.onHand ? r2(freedom.onHand.amount) : null,
    money: moneyFacts(freedom?.money),
    forecastWarning: freedom?.forecast?.ready && freedom.forecast.warning ? {
      date: freedom.forecast.warning.date,
      shortBy: r2(freedom.forecast.warning.short),
      bill: freedom.forecast.warning.bill?.name ?? null,
    } : null,
    debt: {
      total: r2(active.reduce((s, d) => s + num(d.balance), 0)),
      minimums: r2(pays?.minimums),
      payingPerMonth: r2(pays?.monthly),
      planBudgetPerMonth: r2(budget),
      extraPerMonth: r2(state.settings?.extraDebtPayment),
      strategy: { avalanche: 'Highest rate first', snowball: 'Smallest balance first', custom: 'Your own order' }[strategy] ?? STRATEGY_LABELS[strategy] ?? strategy,
      debtFree: sim && !sim.neverEnds && sim.payoffDate !== 'N/A' ? sim.payoffDate : null,
      monthsToGo: sim && !sim.neverEnds ? sim.payoffMonths : null,
      neverEnds: Boolean(sim?.neverEnds),
      interestStillToPay: sim && !sim.neverEnds ? r0(sim.totalInterest) : null,
      debts: active.slice(0, 15).map((d) => {
        const out = sim?.debtPayoffOrder?.find((p) => p.id === d.id);
        // Worked out here, not by the AI: when it's really due, and what a card still has room for.
        const due = safely(() => debtSchedule(d, state, todayIso));
        return {
          name: d.name,
          balance: r2(d.balance),
          apr: r2(safely(() => aprOn(d, day), d.apr)),
          minPayment: r2(d.minPayment),
          dueDay: d.dueDay || null,
          ...(due ? {
            nextDue: due.dueDate, nextPayment: r2(due.amount),
            ...(due.late ? { late: true } : { dueInDays: daysSince(todayIso, due.dueDate) }),
          } : {}),
          ...(d.kind ? { kind: d.kind } : {}),
          ...(num(d.creditLimit) > 0 ? { creditLimit: r0(d.creditLimit), roomOnCard: r2(Math.max(0, num(d.creditLimit) - num(d.balance))) } : {}),
          paidOff: out?.date ?? null,
          paidOffInMonths: out?.month ?? null,
          // A catch-up debt made from a bill's missed payments (Recurring): how far behind it started.
          ...catchUpFacts(state, d, todayIso),
        };
      }),
    },
    recurring: (state.recurringItems || []).filter((r) => r.isActive !== false).slice(0, 25).map((r) => ({
      name: r.name,
      amount: r2(r.amount),
      frequency: r.frequency,
      monthly: r2(monthlyEquivalent(num(r.amount), r.frequency)),
      next: r.nextDate || null,
      type: r.type,
      category: r.category,
    })),
    // Bills past due and not yet paid or added as a debt (the same list Recurring shows): these
    // come before anything merely due soon.
    behind: safely(() => findMissedBills(state, { today: todayIso }), []).slice(0, 10).map((m) => ({
      name: m.name,
      missedPayments: m.count,
      owed: r2(m.owed),
      each: r2(m.amount),
      since: m.since,
      daysBehind: daysSince(m.since, todayIso),
      ...(m.paysDebt ? { paysDebt: (state.debts || []).find((d) => d.id === m.item.debtId)?.name ?? null } : {}),
    })),
    dueSoon: safely(() => getUpcomingReminders(state, { withinDays: 14 }), [])
      .filter((r) => r.kind !== 'savings')
      .slice(0, 12)
      .map((r) => ({ name: r.name, amount: r.amount != null ? r2(r.amount) : null, date: r.dueDate, inDays: r.days, kind: r.kind })),
    budgets: (state.budgetCategories || [])
      .map((c) => ({ name: c.name, limit: r0(safely(() => effectiveBudgetLimit(c, state).limit, c.limit)), spent: r2(spentBy[c.name] || 0) }))
      .filter((c) => c.limit > 0 || c.spent > 0)
      .slice(0, 20),
    goals: (state.savingsGoals || []).slice(0, 8).map((g) => ({
      name: g.name, target: r0(g.targetAmount), saved: r2(g.currentAmount), deadline: g.deadline || null,
    })),
    // Things coming up they want to pay for (Planned expenses), most urgent first, worked out by
    // freedom.js: what's set aside, what each paycheck adds, and whether spare money covers it now.
    planned: freedom?.planned && (freedom.planned.items.length || freedom.planned.done.length) ? {
      spareNow: freedom.planned.spare != null ? r2(freedom.planned.spare) : null,
      setAsidePerPaycheck: r2(freedom.planned.perPaycheck),
      items: freedom.planned.items.slice(0, 12).map((p) => ({
        name: clean(p.name, 40),
        costLow: r2(p.low),
        costHigh: r2(p.high),
        urgency: p.urgencyLabel,
        neededBy: p.dated ? p.readyBy : null,
        aimFor: p.readyBy,
        how: p.saving ? 'saving toward it' : 'pay all at once when money is spare',
        setAside: r2(p.saved),
        stillNeeded: r2(p.gap),
        ...(p.saving && p.gap > 0 ? { perPaycheck: r2(p.perPaycheck), readyOn: p.readyOn, onTrack: p.onTrack } : {}),
        canDoNow: Boolean(p.canDoNow),
        ...(p.status === 'late' ? { late: true } : {}),
      })),
      suggestedNow: freedom.planned.suggest.map((id) => clean(freedom.planned.items.find((p) => p.id === id)?.name, 40)),
      recentlyDone: freedom.planned.done.slice(0, 5).map((d) => ({ name: clean(d.name, 40), paid: r2(d.paid), on: d.doneAt })),
    } : null,
    cuts: safely(() => cutsForAi(state, { today: day }), {}),
    topSpendingMonthly: (snapshot?.topMerchants || []).slice(0, 8).map((m) => ({ name: m.name, category: m.category, monthly: m.monthly })),
    onHandSetOn: state.settings?.onHand?.at ? iso(state.settings.onHand.at) : null,
    settings: {
      mainIncome: { cash: 'cash only', bank: 'bank deposits only', mixed: 'cash and bank' }[state.settings?.incomeMode] ?? 'cash and bank',
      starterFundFirst: Boolean(state.settings?.starterFirst),
      banksLinked: (state.bankLinks || []).length,
    },
    history: safely(() => buildHistory(state.transactions || [], counted, todayIso), null),
  };
}

// ── History: what happened before today ─────────────────────────────────────────

/** Everything they have, each dollar once (utils/freedom.js → moneyTotal). */
export function moneyFacts(m) {
  if (!m?.ready) return null;
  return {
    total: r2(m.total),
    ...(m.typed != null ? { cashAndChecking: r2(m.typed) } : {}),
    ...(m.bank != null ? { bank: r2(m.bank) } : {}),
    ...(m.cash != null ? { cash: r2(m.cash) } : {}),
    savings: r2(m.savings.amount),
    pockets: m.pockets.slice(0, 12).map((p) => ({ name: clean(p.name, 40), amount: r2(p.balance), forBill: p.bill ? clean(p.bill.name, 40) : null, keptIn: p.inBank ? 'bank' : 'cash' })),
  };
}

export const HISTORY_RECENT_DAYS = 60;
export const HISTORY_RECENT_MAX = 120;
const MONTH_FMT = { month: 'short', year: 'numeric' };
const sumTop = (byCat, n = 5) => Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, n).map(([c, v]) => `${c} ${r0(v)}`).join(', ');

/**
 * Past money in and out, so the assistant can answer "how was I doing before 12/2?" or "what did
 * I spend last week?" from the same entries Activity shows. Income that doesn't count (Settings →
 * Main income) is left out of the totals, like everywhere else in the app. Names, dates, amounts
 * and categories only: no notes, ids or account details.
 */
export function buildHistory(transactions, counted, todayIso) {
  const list = transactions
    .filter((t) => t && /^\d{4}-\d{2}-\d{2}/.test(t.date || '') && iso(t.date) <= todayIso && num(t.amount) > 0)
    .map((t) => ({ ...t, date: iso(t.date) }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (!list.length) return { from: null, entries: 0 };
  const isIn = (t) => t.type === 'income' && counted.has(t.id);
  const isOut = isSpending;

  // Paychecks (income that counts), newest first; same-day entries stay separate.
  const paydays = list.filter(isIn).slice(0, 16).map((t) => ({ date: t.date, name: clean(t.name, 30), amount: r2(t.amount) }));

  // Between paychecks: from each payday up to the day before the next one (or today).
  const payDates = [...new Set(list.filter(isIn).map((t) => t.date))].slice(0, 9); // newest first
  const payPeriods = payDates.map((from, i) => {
    const to = i === 0 ? todayIso : addDays(payDates[i - 1], -1);
    let inSum = 0; let out = 0; let debtPaid = 0; let saved = 0;
    const byCat = {};
    for (const t of list) {
      if (t.date < from || t.date > to) continue;
      if (isIn(t)) inSum += num(t.amount);
      if (!t.pastRecord && isSavingsMove(t)) saved += num(t.amount);
      if (isOut(t)) {
        out += num(t.amount);
        byCat[t.category || 'Other'] = (byCat[t.category || 'Other'] || 0) + num(t.amount);
        if (t.category === DEBT_CATEGORY || t.debtId) debtPaid += num(t.amount);
      }
    }
    return { from, to, ...(i === 0 ? { current: true } : {}), in: r2(inSum), out: r2(out), saved: r2(saved), net: r2(inSum - out - saved), debtPaid: r2(debtPaid), topSpending: sumTop(byCat) };
  });

  // Month by month, last 12 months with anything logged.
  const months = new Map();
  for (const t of list) {
    const ym = t.date.slice(0, 7);
    if (!months.has(ym)) {
      if (months.size >= 12) continue;
      months.set(ym, { in: 0, out: 0, saved: 0, debtPaid: 0, byCat: {}, count: 0 });
    }
    const m = months.get(ym);
    m.count += 1;
    if (isIn(t)) m.in += num(t.amount);
    if (!t.pastRecord && isSavingsMove(t)) m.saved += num(t.amount);
    if (isOut(t)) {
      m.out += num(t.amount);
      m.byCat[t.category || 'Other'] = (m.byCat[t.category || 'Other'] || 0) + num(t.amount);
      if (t.category === DEBT_CATEGORY || t.debtId) m.debtPaid += num(t.amount);
    }
  }
  const monthList = [...months.entries()].map(([ym, m]) => ({
    month: new Date(`${ym}-15T12:00:00`).toLocaleDateString('en-US', MONTH_FMT),
    ...(ym === todayIso.slice(0, 7) ? { soFar: true } : {}),
    in: r2(m.in), out: r2(m.out), saved: r2(m.saved), net: r2(m.in - m.out - m.saved), debtPaid: r2(m.debtPaid), entries: m.count, topSpending: sumTop(m.byCat),
  }));

  // Every entry from the last few weeks, newest first, one short line each.
  const since = addDays(todayIso, -HISTORY_RECENT_DAYS);
  const recentAll = list.filter((t) => t.date >= since);
  const recent = recentAll.slice(0, HISTORY_RECENT_MAX).map((t) => {
    const sign = t.type === 'income' ? '+' : '-';
    const note = t.type === 'income' && !counted.has(t.id) ? ' (not counted)' : '';
    return `${t.date} ${sign}${r2(t.amount).toFixed(2)} ${clean(t.name, 32)} [${clean(t.category || 'Other', 16)}]${note}`;
  });

  return {
    from: list[list.length - 1].date,
    entries: list.length,
    paydays,
    payPeriods,
    months: monthList,
    recentFrom: recent.length ? recentAll[Math.min(recentAll.length, HISTORY_RECENT_MAX) - 1].date : null,
    recent,
  };
}

// ── Answers without the AI ──────────────────────────────────────────────────────

/** The questions the assistant answers straight from the app (no AI, works offline). */
export const QUICK_QUESTIONS = [
  { id: 'safe', text: 'What can I spend today?' },
  { id: 'due', text: 'What’s due this week?' },
  { id: 'free', text: 'When will I be debt-free?' },
  { id: 'month', text: 'How’s this month going?' },
];

const QUICK_MATCH = [
  ['safe', /\b(safe to spend|spend today|can i (spend|afford)|how much (can|do) i (have|spend))\b/i],
  ['due', /\b(due|bills?)\b.*\b(this week|soon|coming|next)\b|\bwhat'?s due\b|\bupcoming\b/i],
  ['free', /\bdebt[- ]?free\b|\bpaid off\b.*\bwhen\b|\bwhen\b.*\bpaid off\b/i],
  ['month', /\b(this month|month going|how am i doing)\b/i],
];

/** Which quick question a typed message is, if it's plainly one of them. */
export function matchQuick(text) {
  const t = String(text || '');
  if (t.length > 80) return null;
  return QUICK_MATCH.find(([, re]) => re.test(t))?.[0] ?? null;
}

export function localAnswer(id, facts) {
  if (id === 'safe') {
    const s = facts.safeToSpend;
    if (!s) return facts.income ? 'I can’t tell when your next payday is yet. Log a paycheck or add your pay as a recurring income and I can work it out.' : 'Log some income first (or set your money on hand on the Plan page) and I can work out what’s safe to spend.';
    const until = facts.payday?.date ? ` until payday on ${shortDate(facts.payday.date)}` : ` for the next ${s.days} days`;
    let text = `${s.label}: ${cents(s.todayLimit)} a day${until}, ${money(s.total)} in all.`;
    if (s.spentToday > 0) text += ` Today you’ve spent ${cents(s.spentToday)}, ${s.leftToday < 0 ? `${cents(-s.leftToday)} over` : `${cents(s.leftToday)} left`}.`;
    if (s.billsBeforePayday > 0) text += ` ${money(s.billsBeforePayday)} is already kept back for bills.`;
    if (s.shortBy > 0) text += ` You’re ${money(s.shortBy)} short before payday. Plan shows ways to cover it.`;
    return text;
  }
  if (id === 'due') {
    const week = facts.dueSoon.filter((b) => b.inDays <= 7);
    if (!week.length) return facts.dueSoon.length ? `Nothing in the next 7 days. Next up: ${facts.dueSoon[0].name} on ${shortDate(facts.dueSoon[0].date)}.` : 'Nothing due in the next two weeks that I know of. Add bills on the Recurring page, or ask me to add one.';
    const total = week.reduce((s, b) => s + (b.amount || 0), 0);
    const list = week.map((b) => `${b.name}${b.amount ? ` ${cents(b.amount)}` : ''} (${b.inDays < 0 ? 'overdue' : b.inDays === 0 ? 'today' : shortDate(b.date)})`);
    return `${week.length} due in the next 7 days, ${money(total)} in all:\n${list.map((l) => `- ${l}`).join('\n')}`;
  }
  if (id === 'free') {
    const d = facts.debt;
    if (!d.debts.length) return 'You don’t have any debts in the app. If you have one, tell me about it (name, balance, rate, minimum) and I’ll add it.';
    if (d.neverEnds) return `At ${money(d.planBudgetPerMonth)} a month, your debt never gets paid off. Interest grows faster than you pay. Pay more than the minimums: the Debt page shows how much.`;
    const first = [...d.debts].filter((x) => x.paidOffInMonths != null).sort((a, b) => a.paidOffInMonths - b.paidOffInMonths)[0];
    let text = `Debt-free by ${d.debtFree} (${d.monthsToGo} month${d.monthsToGo === 1 ? '' : 's'}), paying ${money(d.planBudgetPerMonth)} a month on ${money(d.total)} (${d.strategy.toLowerCase()}).`;
    if (d.interestStillToPay) text += ` About ${money(d.interestStillToPay)} of that is interest.`;
    if (first && d.debts.length > 1) text += ` ${first.name} goes first, in ${first.paidOff}.`;
    return text;
  }
  if (id === 'month') {
    const m = facts.month;
    if (!m.in && !m.out) return `Nothing logged in ${m.name} yet.`;
    const over = facts.budgets.filter((b) => b.limit > 0 && b.spent > b.limit + 0.5 && b.name !== DEBT_CATEGORY);
    let text = m.left >= 0
      ? `${money(m.in)} in and ${money(m.out)} out in ${m.name} so far, ${money(m.left)} left with ${m.daysLeft} day${m.daysLeft === 1 ? '' : 's'} to go.`
      : `${money(m.out)} out and ${money(m.in)} in so far in ${m.name}: ${money(-m.left)} more out than in.`;
    if (over.length) text += ` Over budget: ${over.map((b) => `${b.name} by ${money(b.spent - b.limit)}`).join(', ')}.`;
    else if (facts.budgets.some((b) => b.limit > 0)) text += ' Every budget is within its limit.';
    return text;
  }
  return null;
}

// ── Changes the assistant suggests ──────────────────────────────────────────────

export const PROPOSAL_KINDS = [
  'add_debt', 'update_debt', 'add_recurring', 'add_transaction', 'add_goal', 'add_planned', 'set_budget', 'set_extra_debt',
  'update_recurring', 'delete_recurring', 'update_transaction', 'delete_transaction', 'set_money',
];
/** Everything a transaction delete or edit can change (debt balances, bills paid, set-asides, expected money), for Undo. */
const TXN_TOUCHES = ['transactions', 'debts', 'recurringItems', 'expectedIncome', 'plannedExpenses'];
const FREQ_LABEL = { weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly', quarterly: 'every 3 months', yearly: 'yearly' };
const lower = (s) => String(s ?? '').trim().toLowerCase();

/**
 * The logged entry the assistant means: its name (the assistant sees names cut to 32 characters),
 * and the date and amount when given. Several left (no date given): the newest, which the card
 * shows with its date so the person can see it's the right one.
 */
export function findTransaction(transactions, { name, date, amount } = {}) {
  const n = lower(name);
  const d = isoOk(date);
  const a = num(amount) > 0 ? r2(amount) : null;
  if (!n && !(d && a)) return null;
  const nameOk = (t) => {
    const tn = lower(t.name);
    return !n || tn === n || tn.startsWith(n) || (n.length >= 3 && (tn.includes(n) || n.includes(tn)));
  };
  const matches = (transactions || []).filter((t) => t && num(t.amount) > 0
    && nameOk(t)
    && (!d || iso(t.date) === d)
    && (a == null || Math.abs(r2(t.amount) - a) < 0.01));
  // An exact name beats a partial one.
  const exact = matches.filter((t) => lower(t.name) === n);
  const pool = exact.length ? exact : matches;
  return [...pool].sort((x, y) => (iso(x.date) < iso(y.date) ? 1 : iso(x.date) > iso(y.date) ? -1 : 0))[0] ?? null;
}

const findRecurring = (items, name) => findByName((items || []).filter((r) => r.isActive !== false), name);
const txnLines = (t) => [
  ['Entry', clean(t.name, 40)],
  ['Amount', `${t.type === 'income' ? '+' : '−'}${cents(t.amount)}`],
  ['Date', shortDate(iso(t.date))],
  ['Category', t.category || 'Other'],
];
const URGENCIES = { urgent: 'Urgent', soon: 'Soon', later: 'Can wait', someday: 'Nice to have' };

const findByName = (list, name) => {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return list.find((x) => String(x.name || '').trim().toLowerCase() === n)
    ?? list.find((x) => String(x.name || '').toLowerCase().includes(n) || n.includes(String(x.name || '').toLowerCase()))
    ?? null;
};
const pos = (v, max = 1e7) => { const n = num(v); return n > 0 && n <= max ? r2(n) : null; };
const isoOk = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(new Date(`${d}T00:00:00`).getTime()) ? d : null);
const pickCat = (c, list, fallback) => list.find((x) => x.toLowerCase() === String(c || '').trim().toLowerCase()) ?? fallback;
const clean = (s, max = 40) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Turn a suggestion from the AI into a change the app can make, or null if it doesn't make sense
 * against your data (unknown debt, missing amount…). Returns
 * { kind, title, lines: [[label, value]], actions: [reducer actions], touches: [state keys], done }.
 */
export function prepareProposal(p, state, { today = new Date() } = {}) {
  if (!p || !PROPOSAL_KINDS.includes(p.kind)) return null;
  const todayIso = iso(today);
  const debts = state.debts || [];

  if (p.kind === 'add_debt') {
    const name = clean(p.name);
    const balance = pos(p.balance);
    if (!name || !balance) return null;
    if (findByName(debts, name)?.name.toLowerCase() === name.toLowerCase()) return null; // already there
    const apr = Math.min(100, Math.max(0, num(p.apr)));
    const minPayment = pos(p.minPayment) ?? 0;
    const dueDay = Number.isInteger(Number(p.dueDay)) && p.dueDay >= 1 && p.dueDay <= 31 ? Number(p.dueDay) : null;
    const kind = ['card', 'loan', 'bnpl'].includes(p.debtKind) ? p.debtKind : null;
    const payload = { name, balance, apr, minPayment, dueDay, promoApr: null, promoEnd: null, kind, creditLimit: pos(p.creditLimit) };
    return {
      kind: p.kind, title: `Add debt: ${name}`,
      lines: [['Balance', cents(balance)], ['APR', `${r2(apr)}%`], ['Minimum', minPayment ? `${cents(minPayment)}/mo` : 'not set'], ...(dueDay ? [['Due', `day ${dueDay}`]] : [])],
      actions: [{ type: 'ADD_DEBT', payload }], touches: ['debts'], done: `Added ${name} to your debts`, go: 'debt',
    };
  }

  if (p.kind === 'update_debt') {
    const debt = findByName(debts, p.debt || p.name);
    if (!debt) return null;
    const next = { ...debt };
    const lines = [];
    const set = (key, label, val, fmt) => {
      if (val == null || r2(val) === r2(debt[key])) return;
      next[key] = val;
      lines.push([label, `${fmt(debt[key])} → ${fmt(val)}`]);
    };
    set('balance', 'Balance', p.balance != null ? Math.max(0, r2(p.balance)) : null, cents);
    set('apr', 'APR', p.apr != null ? Math.min(100, Math.max(0, r2(p.apr))) : null, (v) => `${r2(v)}%`);
    set('minPayment', 'Minimum', p.minPayment != null ? Math.max(0, r2(p.minPayment)) : null, cents);
    if (p.dueDay != null && Number(p.dueDay) >= 1 && Number(p.dueDay) <= 31 && Number(p.dueDay) !== Number(debt.dueDay)) {
      next.dueDay = Number(p.dueDay);
      lines.push(['Due day', `${debt.dueDay || 'not set'} → ${p.dueDay}`]);
    }
    if (!lines.length) return null;
    return {
      kind: p.kind, title: `Update ${debt.name}`, lines,
      actions: [{ type: 'UPDATE_DEBT', payload: next }], touches: ['debts'], done: `Updated ${debt.name}`, go: 'debt',
    };
  }

  if (p.kind === 'add_recurring') {
    const name = clean(p.name);
    const amount = pos(p.amount);
    if (!name || !amount) return null;
    const income = p.type === 'income';
    const frequency = FREQUENCIES.includes(p.frequency) ? p.frequency : 'monthly';
    const debt = p.debt ? findByName(debts, p.debt) : null;
    const category = debt ? DEBT_CATEGORY : income ? pickCat(p.category, INCOME_NAMES, 'Salary') : pickCat(p.category, EXPENSE_NAMES, 'Subscriptions');
    const type = income ? 'income' : p.type === 'bill' || debt || ['Housing', 'Utilities', 'Healthcare', 'Transport'].includes(category) ? 'bill' : 'subscription';
    const nextDate = isoOk(p.date) && p.date >= addDays(todayIso, -31) ? p.date : todayIso;
    const payload = {
      name, amount, frequency, nextDate, category, type,
      color: income ? '#6FA88A' : type === 'bill' ? '#C7735A' : '#A88BB0',
      ...(debt ? { debtId: debt.id } : {}),
    };
    return {
      kind: p.kind, title: `Add ${income ? 'recurring income' : type}: ${name}`,
      lines: [['Amount', `${cents(amount)} ${frequency}`], ['Next', shortDate(nextDate)], ['Category', category], ...(debt ? [['Pays', debt.name]] : [])],
      actions: [{ type: 'ADD_RECURRING', payload }], touches: ['recurringItems'], done: `Added ${name} to Recurring`, go: 'subscriptions',
    };
  }

  if (p.kind === 'add_transaction') {
    const amount = pos(p.amount);
    if (!amount) return null;
    const income = p.type === 'income';
    const debt = !income && p.debt ? findByName(debts, p.debt) : null;
    const category = debt ? DEBT_CATEGORY : income ? pickCat(p.category, INCOME_NAMES, 'Other') : pickCat(p.category, EXPENSE_NAMES, 'Other');
    const name = clean(p.name) || (debt ? `Debt Payment: ${debt.name}` : category);
    const date = isoOk(p.date) && p.date <= todayIso ? p.date : todayIso;
    const payload = { type: income ? 'income' : 'expense', name, amount, date, category, notes: '', ...(debt ? { debtId: debt.id } : {}) };
    return {
      kind: p.kind, title: `Log ${income ? 'income' : 'spending'}: ${name}`,
      lines: [['Amount', cents(amount)], ['Date', shortDate(date)], ['Category', category], ...(debt ? [['Pays', debt.name]] : [])],
      actions: [{ type: 'ADD_TRANSACTION', payload }], touches: ['transactions', 'debts'], done: `Logged ${name}`, go: 'transactions',
    };
  }

  if (p.kind === 'add_goal') {
    const name = clean(p.name);
    const target = pos(p.amount ?? p.target);
    if (!name || !target) return null;
    const deadline = isoOk(p.date) && p.date > todayIso ? p.date : '';
    return {
      kind: p.kind, title: `New savings goal: ${name}`,
      lines: [['Target', money(target)], ...(deadline ? [['By', shortDate(deadline)]] : [])],
      actions: [{ type: 'ADD_SAVINGS_GOAL', payload: { name, targetAmount: target, currentAmount: 0, deadline, color: '#3b82f6', icon: '🎯' } }],
      touches: ['savingsGoals'], done: `Added the ${name} goal`, go: 'savings',
    };
  }

  if (p.kind === 'add_planned') {
    const name = clean(p.name, 60);
    const a = pos(p.amount);
    const b = pos(p.maxAmount);
    if (!name || !(a || b)) return null;
    const existing = (state.plannedExpenses || []).filter((x) => !x.doneAt);
    if (findByName(existing, name)?.name.toLowerCase() === name.toLowerCase()) return null; // already there
    const low = Math.min(a || b, b || a);
    const high = Math.max(a || b, b || a);
    const urgency = URGENCIES[p.urgency] ? p.urgency : 'soon';
    const date = isoOk(p.date) && p.date >= todayIso ? p.date : '';
    const how = p.plan === 'cash' ? 'cash' : 'save';
    const category = pickCat(p.category, EXPENSE_NAMES, 'Other');
    return {
      kind: p.kind, title: `Plan: ${name}`,
      lines: [
        ['Cost', low === high ? money(low) : `${money(low)}–${money(high)}`],
        ['Urgency', URGENCIES[urgency]],
        ...(date ? [['Needed by', shortDate(date)]] : []),
        ['How', how === 'save' ? 'Save toward it' : 'Pay when money is spare'],
      ],
      actions: [{ type: 'ADD_PLANNED', payload: { name, low, high, urgency, date, how, saved: 0, perPaycheck: null, category, notes: '' } }],
      touches: ['plannedExpenses'], done: `Added ${name} to your planned expenses`, go: 'planned',
    };
  }

  if (p.kind === 'set_budget') {
    const cat = (state.budgetCategories || []).find((c) => c.name.toLowerCase() === String(p.category || p.name || '').trim().toLowerCase());
    const limit = Math.max(0, r0(p.amount));
    if (!cat || num(p.amount) < 0 || limit === r0(cat.limit)) return null;
    return {
      kind: p.kind, title: `${cat.name} budget`,
      lines: [['Monthly limit', `${num(cat.limit) > 0 ? money(cat.limit) : 'none'} → ${limit ? money(limit) : 'none'}`]],
      actions: [{ type: 'UPDATE_BUDGET_CATEGORY', payload: { name: cat.name, limit } }], touches: ['budgetCategories'], done: `Set ${cat.name} to ${money(limit)} a month`, go: 'budget',
    };
  }

  if (p.kind === 'update_recurring') {
    const item = findRecurring(state.recurringItems, p.name);
    if (!item) return null;
    const next = { ...item };
    const lines = [];
    const amount = pos(p.newAmount);
    if (amount != null && r2(amount) !== r2(item.amount)) {
      next.amount = amount;
      lines.push(['Amount', `${cents(item.amount)} → ${cents(amount)}`]);
    }
    if (FREQUENCIES.includes(p.frequency) && p.frequency !== item.frequency) {
      next.frequency = p.frequency;
      lines.push(['How often', `${FREQ_LABEL[item.frequency] ?? item.frequency ?? 'not set'} → ${FREQ_LABEL[p.frequency]}`]);
    }
    const nextDate = isoOk(p.newDate);
    if (nextDate && nextDate >= addDays(todayIso, -31) && nextDate !== item.nextDate) {
      next.nextDate = nextDate;
      lines.push(['Next', `${item.nextDate ? shortDate(item.nextDate) : 'not set'} → ${shortDate(nextDate)}`]);
    }
    // A debt's payment stays in Debt Payment; otherwise a category from the right list.
    const income = item.type === 'income';
    const category = p.category && item.category !== DEBT_CATEGORY ? pickCat(p.category, income ? INCOME_NAMES : EXPENSE_NAMES, null) : null;
    if (category && category !== DEBT_CATEGORY && category !== item.category) {
      next.category = category;
      lines.push(['Category', `${item.category || 'none'} → ${category}`]);
    }
    const newName = clean(p.newName);
    if (newName && lower(newName) !== lower(item.name)) {
      next.name = newName;
      lines.push(['Name', `${item.name} → ${newName}`]);
    }
    if (!lines.length) return null;
    return {
      kind: p.kind, title: `Change ${item.name}`, lines,
      actions: [{ type: 'UPDATE_RECURRING', payload: next }], touches: ['recurringItems'], done: `Updated ${next.name}`, go: 'subscriptions',
    };
  }

  if (p.kind === 'delete_recurring') {
    const item = findRecurring(state.recurringItems, p.name);
    if (!item) return null;
    const what = item.type === 'income' ? 'recurring income' : item.type === 'bill' ? 'bill' : 'subscription';
    return {
      kind: p.kind, title: `Remove ${what}: ${item.name}`,
      lines: [
        ['Amount', `${cents(item.amount)} ${FREQ_LABEL[item.frequency] ?? item.frequency ?? ''}`.trim()],
        ...(item.nextDate ? [['Next', shortDate(item.nextDate)]] : []),
        ...(item.debtId ? [['Pays', (state.debts || []).find((d) => d.id === item.debtId)?.name ?? 'a debt']] : []),
      ],
      actions: [{ type: 'DELETE_RECURRING', id: item.id }], touches: ['recurringItems'], done: `Removed ${item.name}`, go: 'subscriptions',
    };
  }

  if (p.kind === 'update_transaction') {
    const t = findTransaction(state.transactions, p);
    if (!t) return null;
    const next = { ...t };
    const lines = [['Entry', `${clean(t.name, 40)}, ${shortDate(iso(t.date))}`]];
    const amount = pos(p.newAmount);
    if (amount != null && r2(amount) !== r2(t.amount)) {
      next.amount = amount;
      lines.push(['Amount', `${cents(t.amount)} → ${cents(amount)}`]);
    }
    const date = isoOk(p.newDate);
    if (date && date <= todayIso && date !== iso(t.date)) {
      next.date = date;
      lines.push(['Date', `${shortDate(iso(t.date))} → ${shortDate(date)}`]);
    }
    // Moving money into or out of Debt Payment changes a debt's balance: that's done on Activity.
    const category = p.category ? pickCat(p.category, t.type === 'income' ? INCOME_NAMES : EXPENSE_NAMES, null) : null;
    if (category && category !== t.category && category !== DEBT_CATEGORY && t.category !== DEBT_CATEGORY) {
      next.category = category;
      next.categoryEdited = true;
      lines.push(['Category', `${t.category || 'Other'} → ${category}`]);
    }
    const newName = clean(p.newName);
    if (newName && lower(newName) !== lower(t.name)) {
      next.name = newName;
      lines.push(['Name', `${clean(t.name, 40)} → ${newName}`]);
    }
    if (lines.length < 2) return null;
    return {
      kind: p.kind, title: `Fix ${t.type === 'income' ? 'income' : 'spending'}: ${clean(t.name, 40)}`, lines,
      actions: [{ type: 'UPDATE_TRANSACTION', payload: next }], touches: TXN_TOUCHES, done: `Updated ${clean(next.name, 40)}`, go: 'transactions',
    };
  }

  if (p.kind === 'delete_transaction') {
    const t = findTransaction(state.transactions, p);
    if (!t) return null;
    return {
      kind: p.kind, title: `Remove ${t.type === 'income' ? 'income' : 'spending'} entry`,
      lines: [...txnLines(t), ...(t.debtId ? [['Pays', (state.debts || []).find((d) => d.id === t.debtId)?.name ?? 'a debt']] : [])],
      actions: [{ type: 'DELETE_TRANSACTION', id: t.id }], touches: TXN_TOUCHES, done: `Removed ${clean(t.name, 40)}`, go: 'transactions',
    };
  }

  // What's in savings, a pocket, or the cash and checking they typed (moneyChange.js).
  if (p.kind === 'set_money') {
    const place = findPlace(p, state);
    if (!place || p.newAmount == null || !(num(p.newAmount) >= 0) || r2(p.newAmount) === place.now) return null;
    const next = r2(p.newAmount);
    const change = {
      goal: () => ({ type: 'UPDATE_SAVINGS_GOAL', payload: { ...state.savingsGoals.find((g) => g.id === place.id), currentAmount: next } }),
      pocket: () => ({ type: 'UPDATE_POCKET', id: place.id, balance: next, changes: {} }),
      cash: () => ({ type: 'SET_CASH', amount: next }),
      have: () => ({ type: 'UPDATE_SETTINGS', payload: { onHand: { amount: next, at: todayIso } } }),
    }[place.what]();
    return {
      kind: p.kind, title: place.name, lines: [['Was', cents(place.now)], ['Now', cents(next)]],
      actions: [change], touches: [{ goal: 'savingsGoals', have: 'settings' }[place.what] ?? 'pockets'], done: `${place.name} is now ${cents(next)}`, go: 'savings',
    };
  }

  if (p.kind === 'set_extra_debt') {
    const extra = Math.max(0, r0(p.amount));
    const was = r0(state.settings?.extraDebtPayment);
    if (num(p.amount) < 0 || extra === was) return null;
    return {
      kind: p.kind, title: 'Extra toward debt each month',
      lines: [['Extra', `${money(was)} → ${money(extra)}`]],
      actions: [{ type: 'UPDATE_SETTINGS', payload: { extraDebtPayment: extra } }], touches: ['settings'], done: `Paying ${money(extra)} extra on debt each month`, go: 'debt',
    };
  }
  return null;
}

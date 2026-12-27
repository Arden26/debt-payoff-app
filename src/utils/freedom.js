import { addDays, addMonths, toISODate, nextOccurrence } from './formatters.js';
import { countedIncome } from './incomeSource.js';
import { buildIncomePlan, SPEND_GROUP } from './incomePlan.js';
import { debtBudget } from './insights.js';
import { simulatePayoff, getPriorityOrder, aprOn, hasPromo, STRATEGIES } from './debtCalc.js';
import { isDebtPayment } from './debtLink.js';
import { billDebtIds, billShares, monthlyMin } from './billDebts.js';
import { isOwed } from './owed.js';
import { debtDueDates, debtSchedule, usualMonthlyOut, FREQ_TEXT } from './debtSchedule.js';
import { billAsides } from './billAside.js';
import { pocketList, pocketPart, cashOf, coverBills, checkingAccounts, savingsAccounts, accountMoney, typedOnHand, haveSource } from './pockets.js';
import { findCategoryFixes } from './categorySuggest.js';
import { dayToDay } from './dayToDay.js';
import { essentialsFloor, usdText } from './essentials.js';
import { HOME_BILL, goodWeek, carryOver } from './flexPlan.js';

export { essentialsFloor, ESSENTIAL_CATEGORIES, ESSENTIALS_DEFAULT, ESSENTIALS_MIN } from './essentials.js';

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
 *  8. plannedExpenses  things coming up (a windshield, a dentist visit): what to set aside each
 *                      paycheck to be ready, and which you could pay for now with spare cash.
 *                      Their set-asides are held back from Safe to spend like the plan's savings.
 *  9. debtPayments     what to pay from each paycheck: due-soon first (weekly, monthly, yearly),
 *                      then the plan's extra on the next debt in your order.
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
    // Pay that changes each time (utils/comingIn.js): the usual amount you typed, else what the
    // plan's cushioned income gives that many days.
    const varies = Boolean(r.amountVaries) || !(num(r.amount) > 0);
    const estimate = cadence.days === 30 && plan?.ready ? plan.planMonthly : (plan?.ready ? plan.planWeekly / 7 : 0) * cadence.days;
    const amount = varies && !(num(r.amount) > 0) ? estimate : num(r.amount);
    return { date: r.next, days: daysBetween(todayIso, r.next), amount, cadence, source: 'recurring', name: r.name, ...(varies ? { varies: true } : {}), payMode: r.payMode || 'ask' };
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

/** The minimums of every debt a bill pays (a bill paying three Klarna plans: all three). */
function billMinimum(state, b) {
  const ids = b.debtIds || (b.debtId ? [b.debtId] : []);
  return (state?.debts || []).filter((d) => ids.includes(d.id)).reduce((s, d) => s + monthlyMin(d), 0);
}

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
    const paid = billDebtIds(r);
    const kind = paid.length ? 'debt' : r.type === 'subscription' && !isOwed(r, state.debts) ? 'subscription' : 'bill';
    const link = paid.length ? { debtId: paid[0], ...(paid.length > 1 ? { debtIds: paid } : {}) } : { debtId: r.debtId };
    let d = r.nextDate;
    // Not marked paid and already past: due now (once, however many periods it's behind).
    if (d < from) {
      out.push({ id: `${r.id}-${d}`, date: from, dueDate: d, name: r.name, amount: num(r.amount), kind, late: true, recurringId: r.id, ...link, frequency: r.frequency || 'monthly' });
      for (let i = 0; i < 400 && d < from; i++) d = nextOccurrence({ ...r, nextDate: d });
    }
    for (let i = 0; i < 120 && d <= to; i++) {
      out.push({ id: `${r.id}-${d}`, date: d, name: r.name, amount: num(r.amount), kind, recurringId: r.id, ...link, frequency: r.frequency || 'monthly' });
      d = nextOccurrence({ ...r, nextDate: d });
    }
  }
  // Debts not paid by a recurring item: on their own schedule (monthly due day, a weekly or
  // yearly payment you set, or a Klarna pay-in-4 every two weeks). See debtSchedule.js.
  for (const debt of state?.debts || []) {
    for (const p of debtDueDates(debt, state, from, to)) {
      out.push({ id: `debt-${debt.id}-${p.dueDate ?? p.date}`, date: p.date, name: debt.name, amount: p.amount, kind: 'debt', debtId: debt.id, frequency: p.frequency, ...(p.late ? { late: true, dueDate: p.dueDate } : {}) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

// ── Money on hand ───────────────────────────────────────────────────────────────

/**
 * What you have right now.
 *  - typed: the amount you said you had (Settings → or the Safe to spend card), moved on by
 *    everything logged since: income that counts in, spending out.
 *  - bank: the available balance of connected checking accounts (savings left out: that's a cushion),
 *    plus the loose cash you said you hold (utils/pockets.js).
 * Money in pockets is never in here: moneyTotal below adds everything up.
 * null when neither is known.
 */
export function moneyOnHand(state, { today = new Date() } = {}) {
  const todayIso = iso(today);
  const typed = state?.settings?.onHand;
  if (typedOnHand(state)) {
    const fromPocket = pocketPart(state);
    const counted = new Set(countedIncome(state.transactions || [], state.settings).map((t) => t.id));
    // `moved`: put into pockets (-) or taken back out (+) since.
    let amount = Number(typed.amount) + num(typed.moved);
    let moves = 0;
    for (const t of state.transactions || []) {
      if (!t.date || t.date <= typed.at || t.date > todayIso) continue;
      if (t.type === 'income' && counted.has(t.id)) { amount += t.amount || 0; moves++; }
      else if (t.type === 'expense') { amount -= (t.amount || 0) - fromPocket(t); moves++; }
    }
    return { amount: round2(amount), source: 'typed', at: typed.at, typed: round2(Number(typed.amount) + num(typed.moved)), moves };
  }
  const accounts = checkingAccounts(state);
  if (!accounts.length) return null;
  const bank = round2(accounts.reduce((s, a) => s + accountMoney(a), 0));
  const cash = cashOf(state);
  const lastSync = Math.max(...accounts.map((a) => a.lastSync || 0));
  return {
    amount: round2(bank + (cash?.amount || 0)), source: 'bank', bank, accounts: accounts.length, at: lastSync ? toISODate(new Date(lastSync)) : null,
    ...(cash ? { cash: cash.amount, cashAt: cash.at } : {}),
  };
}

/**
 * Savings the app knows about (goals and planned expenses you've put money toward, and connected
 * savings accounts), without counting the same money twice. settings.savingsKept says where the
 * goal money is:
 *  - 'savings': in the connected savings account, so the bigger of the two counts, once.
 *    Assumed when a savings account is connected and you haven't said.
 *  - 'checking': still inside what you have. Not added; `inside` is held from Safe to spend.
 *  - 'apart': somewhere the app can't see. Added. Assumed otherwise.
 */
export function savingsMoney(state, { today = new Date() } = {}) {
  const tracked = round2((state?.savingsGoals || []).reduce((s, g) => s + Math.max(0, num(g.currentAmount)), 0)
    + (state?.plannedExpenses || []).filter((p) => p && !p.doneAt).reduce((s, p) => s + Math.max(0, num(p.saved)), 0));
  const accounts = savingsAccounts(state);
  const bank = round2(accounts.reduce((s, a) => s + accountMoney(a), 0));
  const source = haveSource(state);
  const said = state?.settings?.savingsKept || null;
  const kept = said === 'checking' && source ? 'checking' : (said === 'savings' || !said) && accounts.length ? 'savings' : 'apart';
  let amount = bank + tracked;
  let inside = 0;
  if (kept === 'savings') amount = Math.max(bank, tracked);
  if (kept === 'checking') {
    // A typed amount already went down by what you've put aside since you typed it.
    const at = state.settings.onHand?.at;
    const taken = source === 'typed'
      ? (state.transactions || []).filter((t) => t.type === 'expense' && t.category === 'Savings' && t.date > at && t.date <= iso(today)).reduce((s, t) => s + num(t.amount), 0)
      : 0;
    const out = Math.min(tracked, taken);
    inside = round2(tracked - out);
    amount = bank + out;
  }
  // Worth asking: there is goal money, and a bank balance it could be hiding in.
  return { amount: round2(amount), tracked, bank, kept, said, inside, accounts: accounts.length, ask: !said && tracked > 0 && source === 'bank' };
}

/**
 * All the money you have: bank and cash, pockets and savings, each dollar once. The one total
 * every screen, the assistant and connected apps read. `ready` is false when nothing is known.
 */
export function moneyTotal(state, { today = new Date(), onHand } = {}) {
  const have = onHand !== undefined ? onHand : moneyOnHand(state, { today });
  const pockets = pocketList(state);
  const savings = savingsMoney(state, { today });
  const cash = have?.source === 'typed' ? null : cashOf(state);
  const apart = round2(pockets.filter((p) => !p.held).reduce((s, p) => s + p.balance, 0));
  const inBank = round2(pockets.filter((p) => p.held).reduce((s, p) => s + p.balance, 0));
  const spendable = have ? have.amount : cash?.amount ?? 0;
  return {
    ready: Boolean(have) || Boolean(cash) || pockets.length > 0 || savings.amount > 0,
    total: round2(spendable + apart + savings.amount),
    source: have?.source ?? null,
    typed: have?.source === 'typed' ? have.amount : null,
    bank: have?.source === 'bank' ? have.bank : null,
    cash: cash?.amount ?? null,
    cashAt: cash?.at ?? null,
    pockets,
    pocketsApart: apart,
    pocketsInBank: inBank,
    savings,
  };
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
function spendingBetween(state, from, to) {
  let total = 0;
  const counts = dayToDay(state);
  for (const t of state?.transactions || []) {
    if (!t.date || t.date < from || t.date > to || !counts(t)) continue;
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

// ── Essentials: the floor Safe to spend never goes under ────────────────────────

const niceDay = (d) => dateOf(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

// ── When money is short: trade-offs you confirm ────────────────────────────────

/** Which bills to pay first when there isn't enough for all of them. Lower comes first. */
function billRank(b) {
  if (b.kind === 'subscription') return 3;
  if (HOME_BILL.test(b.name || '') || b.category === 'Housing' || b.category === 'Utilities') return 0;
  if (b.kind === 'debt') return 1;
  return 2;
}

const RANK_WHY = [
  'Keeps a roof and the lights on.',
  'A minimum on time avoids late fees and a hit to your credit.',
  'Due before payday.',
  'Easy to pause and turn back on.',
];

/**
 * The trades you've said yes to, for this pay period only (settings.shortPlan). Each is a key:
 *  'extra'          pay only minimums (or skip the starter fund) this paycheck
 *  'savings'        skip this paycheck's savings
 *  'min:<recurId>'  pay the minimum on a debt whose recurring payment is set higher
 *  'defer:<billId>' pay a bill (or pause a subscription) after payday
 * They lapse on their own once payday comes.
 */
export function shortPlanFor(state, period) {
  const plan = state?.settings?.shortPlan;
  if (!plan || plan.period !== period || !Array.isArray(plan.keys)) return new Set();
  return new Set(plan.keys);
}

/** settings.shortPlan with `key` added or taken away, for UPDATE_SETTINGS. */
export function toggleShortPlan(state, period, key, on = true) {
  const keys = shortPlanFor(state, period);
  if (on) keys.add(key); else keys.delete(key);
  return keys.size ? { period, keys: [...keys] } : null;
}

/** What a bill still needs once its pocket has paid its part. */
const netOf = (b) => b.amount - (b.fromPocket || 0);

/** Ways to cover a shortfall, most painless first; each says how much it frees. */
function shortfallOptions({ state, bills, parts, fund, pay, applied, planned }) {
  const out = [];
  // Planned expenses first: nothing is owed on them yet.
  if (planned && !planned.skipped && planned.savingTotal > 0.5) {
    out.push({ key: 'planned', amount: planned.savingTotal, title: 'Skip saving for planned expenses this paycheck', detail: `${planned.saving.map((x) => x.name).join(', ')} wait${planned.saving.length === 1 ? 's' : ''} a paycheck. Pick it back up on payday.` });
  }
  for (const d of planned?.due || []) {
    if (d.deferred) continue;
    out.push({ key: d.key, amount: d.amount, title: `Do ${d.name} after payday`, detail: `It’s planned for ${niceDay(d.date)}. If it can wait a few days, payday covers it.` });
  }
  if (parts && parts.debtExtra > 0.5 && !applied.has('extra')) {
    out.push(fund.holdingExtra
      ? { key: 'extra', amount: parts.debtExtra, title: 'Pause the starter fund this paycheck', detail: 'Its share waits until next payday. Your debt minimums still get paid.' }
      : { key: 'extra', amount: parts.debtExtra, title: 'Pay only minimums this paycheck', detail: 'The extra you put on debt waits until next payday. Minimums still get paid on time, so no fees and no credit hit.' });
  }
  if (parts && parts.savings > 0.5 && !applied.has('savings')) {
    out.push({ key: 'savings', amount: parts.savings, title: 'Skip savings this paycheck', detail: 'Pick it back up next payday.' });
  }
  for (const b of bills) {
    if (b.kind !== 'debt' || !b.recurringId || !b.debtId) continue;
    const min = billMinimum(state, b);
    const key = `min:${b.recurringId}`;
    // What its pocket covers doesn't come out of the money before payday, so it frees nothing.
    const frees = b.amount - Math.max(min, b.fromPocket || 0);
    if (min > 0 && frees > 0.5 && !applied.has(key) && !applied.has(`defer:${b.id}`)) {
      out.push({ key, amount: frees, title: `Pay the ${usdText(min)} minimum on ${b.name}`, detail: `It’s set to pay ${usdText(b.amount)} on ${niceDay(b.date)}. The minimum keeps it in good standing; pay the rest next payday.` });
    }
  }
  for (const b of bills) {
    if (b.kind !== 'subscription' || applied.has(`defer:${b.id}`) || netOf(b) < 0.5) continue;
    out.push({ key: `defer:${b.id}`, amount: netOf(b), title: `Pause ${b.name}`, detail: `Due ${niceDay(b.date)}. Pause or skip it this month and turn it back on after payday.` });
  }
  if (pay) {
    const late = bills
      .filter((b) => b.kind !== 'subscription' && !b.late && billRank(b) > 0 && netOf(b) >= 0.5 && !applied.has(`defer:${b.id}`))
      .map((b) => ({ b, wait: daysBetween(b.date, pay.date) }))
      .filter(({ wait }) => wait > 0 && wait <= 5)
      .sort((x, y) => x.wait - y.wait);
    for (const { b, wait } of late) {
      const min = applied.has(`min:${b.recurringId}`);
      const amount = min ? (out.find((o) => o.key === `min:${b.recurringId}`)?.amount ?? netOf(b)) : netOf(b);
      out.push({
        key: `defer:${b.id}`, amount, wait, title: `Pay ${b.name} on payday`,
        detail: b.kind === 'debt'
          ? `That’s ${wait} day${wait === 1 ? '' : 's'} after it’s due. Call first and ask to move the due date: a late fee may apply, but lenders don’t report a payment late until it’s 30 days past due.`
          : `That’s ${wait} day${wait === 1 ? '' : 's'} after it’s due. Call before ${niceDay(b.date)} and ask for a short extension; many will give one if you ask first.`,
      });
    }
  }
  return out;
}

/** Days ahead whose bills must be covered before a good week's extra counts. */
const TREAT_DAYS = 10;

/**
 * Money that comes in between paydays (tips, side jobs) for someone whose payday is a recurring
 * paycheck: a cautious guess of what arrives before it. The lower of a slow week (the bottom
 * quarter of the last 13) and the last four weeks' average, and only when it comes in most weeks.
 */
export function earnedBeforePayday(state, pay, plan, { today = new Date() } = {}) {
  if (pay?.source !== 'recurring' || pay.days < 1 || !plan?.ready || plan.avg.weeks < 8) return 0;
  const todayIso = iso(today);
  const paychecks = new Set((state?.recurringItems || []).filter((r) => r.isActive && r.type === 'income').map((r) => r.id));
  const weeks = Array(plan.avg.weeks).fill(0); // newest first
  for (const t of countedIncome(state?.transactions || [], state?.settings)) {
    if (!t.date || t.date > todayIso || t.category === 'Salary' || paychecks.has(t.recurringId)) continue;
    const w = Math.floor(daysBetween(t.date, todayIso) / 7);
    if (w < weeks.length) weeks[w] += t.amount || 0;
  }
  if (weeks.filter((v) => v > 0).length < weeks.length * 0.75) return 0;
  const slow = [...weeks].sort((a, b) => a - b)[Math.floor(weeks.length / 4)];
  const lately = weeks.slice(0, 4).reduce((s, v) => s + v, 0) / 4;
  return round2((Math.min(slow, lately) * pay.days) / 7);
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
 *
 * It never says $0: below your essentials floor (essentialsFloor) it shows the floor instead,
 * labelled "Essentials only today", and when what you have can't cover the floor and the bills,
 * `short` lists trades that would (pay minimums only, skip savings, pause a subscription, move a
 * bill to payday) and the order to pay bills in. Nothing changes until you say yes to a trade
 * (settings.shortPlan, this pay period only).
 */
export function safeToSpend(state, { today = new Date(), income, payday, onHand, starter } = {}) {
  const todayIso = iso(today);
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const pay = payday !== undefined ? payday : nextPayday(state, { today: todayIso, income: plan });
  const cash = onHand !== undefined ? onHand : moneyOnHand(state, { today: todayIso });
  if (!pay && !cash) return { status: 'none', reason: plan?.ready ? 'no-payday' : 'no-income' };

  const days = Math.max(1, pay ? pay.days : 7);
  const until = pay ? addDays(pay.date, -1) : addDays(todayIso, 6);
  const period = pay ? pay.date : until;
  const applied = shortPlanFor(state, period);
  // Bills you're far behind on that the Flexible plan has no money for yet: named, not held back.
  const waits = plan?.ready && plan.plan.flexible ? plan.plan.waiting : new Set();
  const isWaiting = (b) => waits.has(b.recurringId) || (!b.recurringId && waits.has(b.debtId));
  const dueBills = billsBetween(state, todayIso, until);
  const waiting = dueBills.filter(isWaiting);
  const allBills = dueBills.filter((b) => !isWaiting(b));
  const recurCat = Object.fromEntries((state?.recurringItems || []).map((r) => [r.id, r.category]));
  for (const b of allBills) if (b.recurringId && recurCat[b.recurringId]) b.category = recurCat[b.recurringId];
  const periodDays = pay?.cadence?.days ?? 7;
  const parts = partsFor(plan, periodDays);
  const fund = starter ?? starterFund(state, { income: plan, today: dateOf(todayIso) });
  const floor = essentialsFloor(state, { today: todayIso });

  // The trades you said yes to, applied.
  const chosen = [];
  const kept = [];
  const deferred = [];
  for (const b of allBills) {
    if (applied.has(`defer:${b.id}`)) { deferred.push(b); continue; }
    const minKey = `min:${b.recurringId}`;
    if (b.recurringId && b.debtId && applied.has(minKey)) {
      const min = billMinimum(state, b) || b.amount;
      if (min < b.amount) {
        chosen.push({ key: minKey, amount: b.amount - min, title: `Paying the ${usdText(min)} minimum on ${b.name}` });
        kept.push({ ...b, amount: min, full: b.amount });
        continue;
      }
    }
    kept.push(b);
  }
  // A bill with a pocket: that part is already put by.
  const bills = coverBills(state, kept);
  for (const b of deferred) chosen.push({ key: `defer:${b.id}`, amount: b.amount, title: b.kind === 'subscription' ? `${b.name} paused` : `${b.name} paid on payday` });
  const holdExtra = parts && !applied.has('extra') ? parts.debtExtra : 0;
  const holdSavings = parts && !applied.has('savings') ? parts.savings : 0;
  // Planned expenses: this paycheck's share for the ones you're saving toward, and anything
  // dated before payday (see plannedHolds).
  const planned = plannedHolds(state, { today: todayIso, payday: pay, until, applied });
  const holdPlanned = planned.total;
  if (planned.skipped && planned.savingTotal > 0.5) chosen.push({ key: 'planned', amount: planned.savingTotal, title: 'Planned-expense saving skipped this paycheck' });
  for (const d of planned.due) if (d.deferred) chosen.push({ key: d.key, amount: d.amount, title: `${d.name} moved to after payday` });
  if (parts && applied.has('extra') && parts.debtExtra > 0.5) chosen.unshift({ key: 'extra', amount: parts.debtExtra, title: fund.holdingExtra ? 'Starter fund paused this paycheck' : 'Minimums only on debt this paycheck' });
  if (parts && applied.has('savings') && parts.savings > 0.5) chosen.splice(applied.has('extra') ? 1 : 0, 0, { key: 'savings', amount: parts.savings, title: 'Savings skipped this paycheck' });

  const billsTotal = bills.reduce((s, b) => s + b.amount, 0);
  const covered = bills.reduce((s, b) => s + (b.fromPocket || 0), 0);
  const coveredBy = [...new Set(bills.filter((b) => b.fromPocket).map((b) => b.pocketName))];
  // Pockets and savings that sit inside the bank balance are spoken for.
  const holdPockets = pocketList(state).filter((p) => p.held).reduce((s, p) => s + p.balance, 0);
  const holdKept = savingsMoney(state, { today: todayIso }).inside;
  // Money put by for bills after payday stays held. Ones due sooner are in `bills` in full.
  const holdAside = Object.values(billAsides(state, dateOf(todayIso)))
    .filter((a) => a.due > until)
    .reduce((s, a) => s + a.saved, 0);

  const earning = cash ? earnedBeforePayday(state, pay, plan, { today: todayIso }) : 0;
  let fromMoney = null;
  if (cash) {
    const free = cash.amount + earning - billsTotal - holdExtra - holdSavings - holdPlanned - holdAside + covered - holdPockets - holdKept;
    fromMoney = {
      total: free,
      // Money still to come can't be spent before it's here.
      perDay: earning > 0 ? Math.min(free / days, cash.amount) : free / days,
      lines: [
        { label: cash.source === 'bank' ? 'In your bank' : 'Money you have', amount: cash.amount - (cash.cash || 0) },
        ...(cash.cash > 0 ? [{ label: 'Cash you hold', amount: cash.cash }] : []),
        ...(earning > 0.5 ? [{ label: 'Tips and other pay before payday (a slow-week guess)', amount: earning }] : []),
        ...(billsTotal > 0 ? [{ label: `${bills.length} bill${bills.length === 1 ? '' : 's'} before payday`, amount: -billsTotal }] : []),
        ...(covered > 0 ? [{ label: coveredBy.length === 1 ? `Paid from your ${coveredBy[0]} pocket` : 'Paid from your pockets', amount: covered }] : []),
        ...(holdPockets > 0.5 ? [{ label: 'In pockets (in your bank)', amount: -holdPockets }] : []),
        ...(holdKept > 0.5 ? [{ label: 'Kept in your checking for savings', amount: -holdKept }] : []),
        ...(holdExtra > 0.5 ? [{ label: fund.holdingExtra ? 'Starter fund (instead of extra debt)' : 'Extra for debt (your plan)', amount: -holdExtra }] : []),
        ...(holdSavings > 0.5 ? [{ label: 'Savings (your plan)', amount: -holdSavings }] : []),
        ...(!planned.skipped && planned.savingTotal > 0.5 ? [{ label: 'Set aside for planned expenses', amount: -planned.savingTotal }] : []),
        ...(holdAside > 0.5 ? [{ label: 'Set aside for upcoming bills', amount: -holdAside }] : []),
        ...(planned.dueTotal > 0.5 ? [{ label: `Planned before payday (${planned.due.filter((d) => !d.deferred).map((d) => d.name).join(', ')})`, amount: -planned.dueTotal }] : []),
      ],
    };
  }

  // Spending a bit more: a good week, and what was left of last pay period's money.
  let treat = null;
  if (parts && plan.plan.flexible) {
    const soon = coverBills(state, billsBetween(state, todayIso, addDays(todayIso, TREAT_DAYS - 1)).filter((b) => !isWaiting(b)));
    const start = pay ? addDays(pay.date, -periodDays) : null;
    const before = start && plan.avg.weeks * 7 >= periodDays * 2 ? spendingBetween(state, addDays(start, -periodDays), addDays(start, -1)) : 0;
    treat = { ...goodWeek(plan.avg, { cash: cash?.amount ?? null, billsSoon: soon.reduce((s, b) => s + netOf(b), 0) }), carried: carryOver(parts.spending, before) };
  }

  let fromPlan = null;
  if (parts && pay) {
    const start = addDays(pay.date, -periodDays);
    const spent = spendingBetween(state, start, todayIso);
    const left = parts.spending + (treat?.amount ?? 0) + (treat?.carried ?? 0) - spent;
    fromPlan = {
      total: left,
      perDay: left / days,
      spent,
      allowance: parts.spending,
      lines: [
        { label: `Spending money this ${pay.cadence.days === 7 ? 'week' : 'pay period'} (your plan)`, amount: parts.spending },
        ...(treat?.amount > 0 ? [{ label: 'Good week extra', amount: treat.amount }] : []),
        ...(treat?.carried > 0 ? [{ label: 'Left over from last pay period', amount: treat.carried }] : []),
        ...(spent > 0 ? [{ label: 'Spent on day-to-day and shopping since payday', amount: -spent }] : []),
      ],
    };
  }

  const pick = fromMoney && fromPlan ? (fromMoney.perDay <= fromPlan.perDay ? 'money' : 'plan') : fromMoney ? 'money' : 'plan';
  const picked = pick === 'money' ? fromMoney : fromPlan;
  if (!picked) return { status: 'none', reason: 'no-income' };
  const raw = picked.perDay;

  // Below the floor: show the floor, and (when what you have can't cover it) how to make it work.
  const essentialsOnly = raw < floor.perDay;
  const need = floor.perDay * days;
  let short = null;
  if (fromMoney && fromMoney.total < need - 0.5) {
    const gap = need - fromMoney.total;
    const options = shortfallOptions({ state, bills, parts: parts && { ...parts, debtExtra: holdExtra, savings: holdSavings }, fund, pay, applied, planned });
    // The fewest trades, in order, that close the gap.
    let covered = 0;
    for (const o of options) {
      if (covered >= gap - 0.5) break;
      o.suggested = true;
      covered += o.amount;
    }
    // Bills in the order to pay them, after keeping the floor for essentials.
    let left = cash.amount + earning - need - holdExtra - holdSavings - holdPlanned - holdPockets - holdKept;
    const order = [...bills]
      .sort((a, b) => billRank(a) - billRank(b) || a.date.localeCompare(b.date) || b.amount - a.amount)
      .map((b) => {
        const rank = billRank(b);
        const ok = left >= netOf(b) - 0.005;
        if (ok) left -= netOf(b);
        return { ...b, rank, why: RANK_WHY[rank], covered: ok };
      });
    short = {
      gap,
      options,
      fixable: covered >= gap - 0.5,
      // What's still short if you take every trade.
      after: Math.max(0, gap - options.reduce((s, o) => s + o.amount, 0)),
      order,
      uncovered: order.filter((b) => !b.covered),
    };
  }

  const perDay = essentialsOnly ? floor.perDay : raw;
  const status = short ? (short.fixable ? 'tight' : 'over') : raw < -0.5 ? 'over' : raw < 5 || essentialsOnly ? 'tight' : 'ok';
  return {
    status,
    perDay,
    raw,
    total: picked.total,
    days,
    payday: pay,
    basis: pick,
    lines: picked.lines,
    other: pick === 'money' ? fromPlan : fromMoney,
    fromMoney,
    fromPlan,
    bills,
    billsTotal,
    onHand: cash,
    floor,
    essentialsOnly,
    label: essentialsOnly ? 'Essentials only today' : 'Safe to spend today',
    short,
    chosen,
    period,
    planned,
    waiting,
    treat,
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
  const bills = coverBills(state, billsBetween(state, todayIso, end));
  // Planned expenses with a date come out then too (what isn't set aside yet).
  for (const item of state?.plannedExpenses || []) {
    if (!item || item.doneAt || !isoOk(item.date) || item.date > end) continue;
    const p = planPlanned(item, { today: todayIso, payday: pay });
    if (p.gap > 0.005) bills.push({ id: `planned-${p.id}`, date: p.readyBy < todayIso ? todayIso : p.readyBy, name: p.name, amount: p.gap, kind: 'planned', plannedId: p.id });
  }
  bills.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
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
      // Cash in a pocket pays its part; a pocket kept in the bank still comes out of the bank.
      balance -= b.pocketHeld ? b.amount : netOf(b);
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
  const weekSpent = spendingBetween(state, addDays(todayIso, -6), todayIso);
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

// ── 8. Planned expenses ─────────────────────────────────────────────────────────

/**
 * How urgent a planned expense is, most urgent first. `months` is how soon to be ready when no
 * date is set, so an undated "Urgent" one is planned for a month from now.
 */
export const URGENCY = [
  { id: 'urgent', label: 'Urgent', months: 1, hint: 'Can’t wait: safety, health, getting to work' },
  { id: 'soon', label: 'Soon', months: 3, hint: 'In the next few weeks or months' },
  { id: 'later', label: 'Can wait', months: 6, hint: 'Needed, but not yet' },
  { id: 'someday', label: 'Nice to have', months: 12, hint: 'When there’s money to spare' },
];
export const urgencyOf = (id) => URGENCY.find((u) => u.id === id) ?? URGENCY[1];
const urgencyRank = (id) => Math.max(0, URGENCY.findIndex((u) => u.id === id));
const isoOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

/** The cost of a planned expense: low ≤ high, both the same when there's one number. */
export function plannedRange(item) {
  const a = Math.max(0, num(item?.low));
  const b = Math.max(0, num(item?.high));
  const low = a > 0 && b > 0 ? Math.min(a, b) : a || b;
  const high = Math.max(a, b);
  return { low, high, mid: (low + high) / 2, range: high - low > 0.5 };
}

/** Paydays from today up to and including `until` (at least one). */
function paychecksUntil(todayIso, until, pay) {
  if (!pay?.date) return Math.max(1, Math.floor(daysBetween(todayIso, until) / 14));
  let n = 0;
  for (let d = pay.date; d <= until && n < 400; d = stepFrom(d, pay.cadence)) n++;
  return Math.max(1, n);
}

/** The nth payday from the next one (1 = next payday). */
function nthPayday(todayIso, n, pay) {
  if (!pay?.date) return addDays(todayIso, 14 * n);
  let d = pay.date;
  for (let i = 1; i < n && i < 400; i++) d = stepFrom(d, pay.cadence);
  return d;
}

/** What's been set aside for each planned expense from `from` to `to` (its "Set aside" entries). */
function setAsideBetween(transactions, from, to) {
  const out = {};
  for (const t of transactions || []) {
    if (!t.plannedId || t.plannedKind !== 'set-aside' || !t.date || t.date < from || t.date > to) continue;
    out[t.plannedId] = (out[t.plannedId] || 0) + (t.amount || 0);
  }
  return out;
}

/**
 * One planned expense worked out: plan for the top of the range so it's covered, then
 *  - saving toward it: split what's left over the paydays until it's needed (its date, or by
 *    urgency: a month for Urgent, 3 for Soon, 6 for Can wait, a year for Nice to have), or your
 *    own amount a paycheck, which says when you'd be ready;
 *  - paying when there's cash: nothing set aside; it shows when spare money covers it.
 */
export function planPlanned(item, { today = new Date(), payday = null } = {}) {
  const todayIso = iso(today);
  const { low, high, mid, range } = plannedRange(item);
  const saved = Math.max(0, num(item?.saved));
  const target = high;
  const gap = Math.max(0, round2(target - saved));
  const gapLow = Math.max(0, round2(low - saved));
  const u = urgencyOf(item?.urgency);
  const dated = isoOk(item?.date);
  const readyBy = dated ? item.date : addMonths(todayIso, u.months);
  const daysLeft = daysBetween(todayIso, readyBy);
  const saving = item?.how !== 'cash';
  const paychecks = paychecksUntil(todayIso, readyBy, payday);
  const own = num(item?.perPaycheck);
  let perPaycheck = 0;
  let readyOn = null;
  if (saving && gap > 0) {
    perPaycheck = own > 0 ? Math.min(own, gap) : Math.ceil((gap / paychecks) * 100) / 100;
    readyOn = nthPayday(todayIso, Math.ceil(gap / perPaycheck - 0.0001), payday);
  }
  const cadenceDays = payday?.cadence?.days ?? 14;
  const done = Boolean(item?.doneAt);
  const status = done ? 'done'
    : gap <= 0.005 ? 'ready'
    : dated && readyBy < todayIso ? 'late'
    : dated && daysLeft <= 14 ? 'due'
    : 'planned';
  return {
    id: item?.id,
    name: item?.name || 'Planned expense',
    item,
    low, high, mid, range, saved, target, gap, gapLow,
    pct: target > 0 ? Math.min(100, (saved / target) * 100) : 0,
    urgency: u.id,
    urgencyLabel: u.label,
    rank: urgencyRank(u.id),
    dated,
    readyBy,
    daysLeft,
    saving,
    paychecks,
    perPaycheck: round2(perPaycheck),
    perMonth: round2(perPaycheck * (30.44 / (cadenceDays === 30 ? 30.44 : cadenceDays))),
    ownAmount: own > 0,
    readyOn,
    onTrack: !saving || !readyOn || readyOn <= readyBy,
    status,
    category: item?.category || 'Other',
  };
}

/**
 * What planned expenses hold back from Safe to spend this pay period:
 *  - `saving`: each one you're saving toward, its share for this paycheck, less what you've
 *    already set aside since payday;
 *  - `due`: anything dated before payday that isn't covered yet (saving or paying at once).
 * `applied` are the trades you said yes to: 'planned' skips this paycheck's saving, and
 * 'defer:planned-<id>' moves a dated one to after payday.
 */
export function plannedHolds(state, { today = new Date(), payday = null, until, applied = new Set() } = {}) {
  const todayIso = iso(today);
  const end = until ?? (payday ? addDays(payday.date, -1) : addDays(todayIso, 6));
  const periodDays = payday?.cadence?.days ?? 7;
  const start = payday ? addDays(payday.date, -periodDays) : addDays(todayIso, -6);
  const already = setAsideBetween(state?.transactions, start, todayIso);
  const saving = [];
  const due = [];
  for (const item of state?.plannedExpenses || []) {
    if (!item || item.doneAt) continue;
    const p = planPlanned(item, { today: todayIso, payday });
    if (p.gap <= 0.005) continue;
    if (p.dated && p.readyBy <= end) {
      due.push({ id: p.id, key: `defer:planned-${p.id}`, name: p.name, amount: p.gap, date: p.readyBy < todayIso ? todayIso : p.readyBy, deferred: applied.has(`defer:planned-${p.id}`) });
      continue;
    }
    if (!p.saving) continue;
    const left = Math.max(0, round2(p.perPaycheck - (already[p.id] || 0)));
    if (left > 0.005) saving.push({ id: p.id, name: p.name, amount: left });
  }
  const savingTotal = round2(saving.reduce((s, x) => s + x.amount, 0));
  const dueTotal = round2(due.filter((d) => !d.deferred).reduce((s, x) => s + x.amount, 0));
  const skip = applied.has('planned');
  return {
    saving, due, savingTotal, dueTotal, skipped: skip,
    total: round2((skip ? 0 : savingTotal) + dueTotal),
  };
}

/**
 * The planned-expenses list for the page, Today, the Plan page and the assistant.
 * `spare` is money you could use now: what you have, less bills and set-asides before payday,
 * less your essentials floor for every day until then. Each item says whether spare money
 * covers it (its own set-aside counts back, since paying it ends it), and `suggest` is the most
 * urgent ones that fit, in order.
 */
export function plannedExpenses(state, { today = new Date(), payday = null, safe = null } = {}) {
  const todayIso = iso(today);
  const all = (state?.plannedExpenses || []).filter((x) => x && typeof x === 'object');
  const holds = safe?.planned ?? plannedHolds(state, { today: todayIso, payday });
  const holdOf = new Map(holds.saving.map((h) => [h.id, h.amount]));
  for (const d of holds.due) if (!d.deferred) holdOf.set(d.id, (holdOf.get(d.id) || 0) + d.amount);
  const days = safe?.days ?? null;
  const floorPerDay = safe?.floor?.perDay ?? null;
  const spare = safe?.fromMoney && days != null && floorPerDay != null
    ? Math.max(0, round2(safe.fromMoney.total - floorPerDay * days))
    : null;

  const active = all.filter((x) => !x.doneAt).map((x) => {
    const p = planPlanned(x, { today: todayIso, payday });
    const room = spare != null ? spare + (holds.skipped && !p.dated ? 0 : holdOf.get(p.id) || 0) : null;
    return {
      ...p,
      hold: holdOf.get(p.id) || 0,
      canDoNow: room != null && p.gap > 0 && room >= p.gap - 0.5,
      canDoLow: room != null && p.gapLow > 0 && room >= p.gapLow - 0.5,
    };
  }).sort((a, b) => a.rank - b.rank || (a.dated === b.dated ? 0 : a.dated ? -1 : 1) || a.readyBy.localeCompare(b.readyBy) || a.gap - b.gap);

  // The most urgent ones that spare money covers, one after another.
  const suggest = [];
  if (spare != null) {
    let left = spare;
    for (const p of active) {
      if (p.gap <= 0.005) continue;
      const room = left + p.hold;
      if (room >= p.gap - 0.5) { suggest.push(p.id); left = Math.max(0, room - p.gap); }
    }
  }

  const done = all.filter((x) => x.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
  return {
    items: active,
    done,
    spare,
    floorPerDay,
    days,
    holds,
    suggest,
    totalLow: round2(active.reduce((s, p) => s + p.low, 0)),
    totalHigh: round2(active.reduce((s, p) => s + p.high, 0)),
    saved: round2(active.reduce((s, p) => s + p.saved, 0)),
    perPaycheck: round2(active.filter((p) => p.saving).reduce((s, p) => s + p.perPaycheck, 0)),
    perMonth: round2(active.filter((p) => p.saving).reduce((s, p) => s + p.perMonth, 0)),
    late: active.filter((p) => p.status === 'late'),
    dueSoon: active.filter((p) => p.status === 'due'),
    ready: active.filter((p) => p.status === 'ready'),
  };
}

// ── 9. Debt payments, paycheck by paycheck ──────────────────────────────────────

const AVG_MONTH_DAYS = 365 / 12;
const IRREGULAR_BUFFER = 7;     // irregular pay: cover what's due in the week after payday too
const LATER_DAYS = 120;         // yearly / quarterly payments looked ahead for setting aside

const dayText = (d) => dateOf(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

/**
 * What to pay and when, paycheck by paycheck: everything due before each payday first (soonest
 * first, overdue at the top), then the plan's extra for debt on the debt your strategy picks.
 * Reads the same numbers as Safe to spend (nextPayday, billsBetween, the plan's debt share,
 * the starter fund, the trades in settings.shortPlan), so the two never disagree.
 *
 *  - Weekly, every-2-weeks, monthly and yearly payments land on their own dates (debtSchedule.js:
 *    recurring items, Klarna pay-in-4, a frequency set on the debt, or the monthly due day).
 *  - Each payment goes to the paycheck before it's due. When pay is irregular (income swings a
 *    lot, or payday is a guess or overdue), what's due in the week after a payday is covered by
 *    the paycheck before it, in case pay comes late.
 *  - A paycheck that has to cover more than usual (a yearly bill lands) puts the extra on hold
 *    by that much, and yearly payments coming later get a per-paycheck set-aside.
 *  - The extra goes to the first debt in your plan's order; anything over its balance rolls on.
 */
export function debtPayments(state, { today = new Date(), income, payday, safe, starter } = {}) {
  const todayIso = iso(today);
  const plan = income ?? buildIncomePlan(state, { today: dateOf(todayIso) });
  const pay = payday !== undefined ? payday : nextPayday(state, { today: todayIso, income: plan });
  const fund = starter ?? starterFund(state, { income: plan, today: dateOf(todayIso) });
  const active = (state?.debts || []).filter((d) => num(d.balance) > 0);
  const debtsById = new Map(active.map((d) => [d.id, d]));
  if (!active.length) return { ready: false, reason: 'no-debts' };

  const cadence = pay?.cadence ?? CADENCES[0];
  const periodDays = cadence.days === 30 ? AVG_MONTH_DAYS : cadence.days;
  const steadiness = plan?.ready ? plan.steadiness?.label : null;
  const irregular = Boolean(pay) && (steadiness === 'irregular' || steadiness === 'variable' || pay.source === 'guess' || pay.late);
  const buffer = irregular && !safe?.short ? IRREGULAR_BUFFER : 0;

  // Paydays: the next three (or weeks from today, before any income is logged).
  const p1 = pay ? pay.date : addDays(todayIso, 7);
  const p2 = pay ? stepFrom(p1, cadence) : addDays(p1, 7);
  const p3 = pay ? stepFrom(p2, cadence) : addDays(p2, 7);
  const edges = [todayIso, addDays(p1, buffer), addDays(p2, buffer), addDays(p3, buffer)];
  const all = coverBills(state, billsBetween(state, todayIso, addDays(edges[3], -1)));
  const recurCat = Object.fromEntries((state?.recurringItems || []).map((r) => [r.id, r.category]));
  for (const b of all) if (b.recurringId && recurCat[b.recurringId]) b.category = recurCat[b.recurringId];

  // The plan's extra for debt, per paycheck.
  const parts = partsFor(plan, periodDays);
  const planExtra = parts ? parts.debtExtra : 0;
  const usual = (usualMonthlyOut(state, dateOf(todayIso)) * periodDays) / AVG_MONTH_DAYS;
  const applied = pay ? shortPlanFor(state, pay.date) : new Set();

  const strategy = state.settings?.debtStrategy || STRATEGIES.AVALANCHE;
  const order = getPriorityOrder(active.map((d) => ({ ...d, balance: num(d.balance), apr: num(aprOn(d, dateOf(todayIso))), minPayment: num(d.minPayment) })), strategy).map((d) => d.id);
  const owed = new Map(active.map((d) => [d.id, num(d.balance)]));
  const schedules = new Map(active.map((d) => [d.id, debtSchedule(d, state, todayIso)]));

  const sortDue = (a, b) => (b.late ? 1 : 0) - (a.late ? 1 : 0) || a.date.localeCompare(b.date) || billRank(a) - billRank(b) || b.amount - a.amount;
  const windows = [];
  for (let w = 0; w < 3; w++) {
    const from = edges[w];
    const to = addDays(edges[w + 1], -1);
    const paydayDate = w === 0 ? null : [p1, p2][w - 1];
    const due = all.filter((b) => b.date >= from && b.date <= to).sort(sortDue).map((b) => {
      const debt = b.debtId ? debtsById.get(b.debtId) : null;
      const early = buffer > 0 && w < 2 && b.date >= [p1, p2][w];
      return {
        id: b.id, name: b.name, amount: b.amount, date: b.date, dueDate: b.dueDate ?? b.date, kind: b.kind,
        debtId: b.debtId ?? null, ...(b.debtIds ? { debtIds: b.debtIds } : {}), recurringId: b.recurringId ?? null, late: Boolean(b.late), early,
        frequency: b.frequency || 'monthly', often: FREQ_TEXT[b.frequency || 'monthly'] ?? 'monthly',
        isDebt: Boolean(debt), ...(b.fromPocket ? { fromPocket: b.fromPocket } : {}),
      };
    });
    for (const d of due) {
      // A bill paying several debts comes off each by its part (utils/billDebts.js).
      const parts = d.debtIds ? billShares({ ...d, type: 'bill' }, active) : d.debtId ? [{ debtId: d.debtId, amount: d.amount }] : [];
      for (const p of parts) if (owed.has(p.debtId)) owed.set(p.debtId, Math.max(0, owed.get(p.debtId) - p.amount));
    }
    const dueTotal = due.reduce((s2, d) => s2 + d.amount, 0);
    const debtDue = due.filter((d) => d.isDebt);

    // The extra: the plan's extra, less however much more than usual is due from this paycheck
    // (rent week, a yearly bill). A light paycheck never adds more than the plan's extra: the
    // money the plan keeps for bills is still needed for the heavier weeks.
    const share = w === 0 ? Math.min(1, (daysBetween(from, edges[1]) || 1) / periodDays) : 1;
    const heavy = Math.max(0, due.reduce((s2, d) => s2 + netOf(d), 0) - usual * share);
    let extra = parts ? Math.max(0, planExtra * share - heavy) : 0;
    let note = null;
    let bump = null;
    const big = [...due].filter((d) => d.frequency === 'yearly' || d.frequency === 'quarterly').sort((a, b) => b.amount - a.amount)[0]
      ?? [...due].sort((a, b) => b.amount - a.amount)[0];
    if (planExtra > 0.5 && heavy > 0.5) {
      bump = { over: round2(heavy), name: big?.name, often: big?.often };
      note = `${big?.name ?? 'More bills'}${big && big.frequency !== 'monthly' ? ` (${big.often})` : ''} makes this a bigger ${w === 0 ? 'stretch' : 'paycheck'} for bills, so ${extra > 0.5 ? 'less' : 'no'} extra goes on debt.`;
    }
    if (w === 0 && (applied.has('extra') || safe?.short)) {
      extra = 0;
      bump = null;
      note = applied.has('extra') ? 'You chose minimums only until payday.' : 'Money is short before payday, so only what’s due.';
    }
    // Starter fund first: the extra fills it instead.
    let toStarter = 0;
    if (fund.holdingExtra && extra > 0.5) {
      toStarter = Math.min(extra, fund.gap);
      extra -= toStarter;
    }
    const extras = [];
    let left = extra;
    for (const id of order) {
      if (left <= 0.5) break;
      const room = owed.get(id) || 0;
      if (room <= 0.005) continue;
      const put = Math.min(left, room);
      owed.set(id, room - put);
      left -= put;
      const debt = debtsById.get(id);
      const s2 = schedules.get(id);
      extras.push({ debtId: id, name: debt.name, amount: round2(put), clears: room - put <= 0.005, nextDue: s2?.late ? s2.dueDate : s2?.next ?? null });
    }
    windows.push({
      key: w === 0 ? 'now' : `pay${w}`,
      title: w === 0 ? (pay ? 'Before payday' : 'This week') : pay ? `Payday ${dayText(paydayDate)}` : w === 1 ? 'Next week' : 'Week after',
      from, to, payday: paydayDate,
      income: w === 0 || !pay ? null : round2(pay.amount || 0),
      due, dueTotal: round2(dueTotal),
      debtDue, debtDueTotal: round2(debtDue.reduce((s2, d) => s2 + d.amount, 0)),
      otherTotal: round2(dueTotal - debtDue.reduce((s2, d) => s2 + d.amount, 0)),
      otherCount: due.length - debtDue.length,
      extras, extraTotal: round2(extras.reduce((s2, e) => s2 + e.amount, 0)),
      toStarter: round2(toStarter),
      note, bump,
    });
  }

  // Yearly and every-3-months payments coming after these paychecks: set a little aside now.
  const laterFrom = edges[3];
  const laterTo = addDays(todayIso, LATER_DAYS);
  const asides = billAsides(state, dateOf(todayIso));
  const soon = new Set(all.map((b) => b.recurringId).filter(Boolean));
  const pockets = new Map(pocketList(state).filter((p) => p.bill && !soon.has(p.billId)).map((p) => [p.billId, p.balance]));
  const seen = new Set();
  const later = laterTo >= laterFrom
    ? billsBetween(state, laterFrom, laterTo)
      // Only payments first due after these paychecks (billsBetween also lists ones due earlier as late).
      .filter((b) => !b.late && (b.frequency === 'yearly' || b.frequency === 'quarterly'))
      // Only the next one of each.
      .filter((b) => {
        const billId = b.recurringId || b.debtId;
        return !seen.has(billId) && seen.add(billId);
      })
      .map((b) => {
        const billId = b.recurringId || b.debtId;
        const kept = asides[billId];
        const saved = Math.min(round2((kept?.saved ?? 0) + (pockets.get(billId) || 0)), b.amount);
        const checks = pay ? Math.max(1, Math.floor(daysBetween(todayIso, b.date) / periodDays)) : Math.max(1, Math.floor(daysBetween(todayIso, b.date) / 7));
        return { id: b.id, billId, name: b.name, amount: b.amount, date: b.date, often: FREQ_TEXT[b.frequency], paychecks: checks, perPaycheck: round2((b.amount - saved) / checks), saved, lastId: kept?.ids.at(-1) ?? null };
      })
    : [];

  const focusId = order.find((id) => (num(debtsById.get(id)?.balance)) > 0);
  const focusDebt = debtsById.get(focusId);
  const focusSchedule = schedules.get(focusId);
  const STRATEGY_WHY = {
    avalanche: 'it has the highest rate, so each extra dollar saves the most interest',
    snowball: 'it has the smallest balance, so it’s gone soonest',
  };
  const first = windows.flatMap((w) => w.debtDue)[0] ?? null;
  return {
    ready: true,
    irregular,
    buffer,
    cadence,
    payday: pay,
    planExtra: round2(planExtra),
    usual: round2(usual),
    holdingForStarter: fund.holdingExtra,
    windows,
    later,
    next: first,
    focus: focusDebt ? {
      debtId: focusDebt.id, name: focusDebt.name, balance: num(focusDebt.balance),
      nextDue: focusSchedule ? (focusSchedule.late ? focusSchedule.dueDate : focusSchedule.next) : null,
      often: focusSchedule ? FREQ_TEXT[focusSchedule.frequency] : null,
      why: STRATEGY_WHY[strategy] ?? 'it’s first in your payoff order',
    } : null,
    why: [
      'Payments due soon come first, in date order, each from the paycheck before it.',
      irregular ? `Your pay ${pay?.late ? 'is overdue' : pay?.source === 'guess' ? 'date is a guess so far' : 'varies a lot'}, so the week after each payday is covered by the paycheck before it.` : null,
      planExtra > 0.5 ? `Then your plan’s extra for debt, about ${usdText(planExtra)} a paycheck, goes on ${focusDebt?.name ?? 'your first debt'}.` : 'Your plan has no extra for debt right now, so this covers what’s due.',
    ].filter(Boolean),
  };
}

// ── Everything at once (one plan, computed once) ────────────────────────────────

export function buildFreedom(state, { today = new Date(), income: given } = {}) {
  const todayIso = iso(today);
  const day = dateOf(todayIso);
  const income = given ?? buildIncomePlan(state, { today: day });
  const payday = nextPayday(state, { today: todayIso, income });
  const onHand = moneyOnHand(state, { today: todayIso });
  const starter = starterFund(state, { income, today: day });
  const out = {
    money: moneyTotal(state, { today: todayIso, onHand }),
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
  out.planned = plannedExpenses(state, { today: todayIso, payday, safe: out.safe });
  out.payments = debtPayments(state, { today: todayIso, income, payday, safe: out.safe, starter });
  return out;
}

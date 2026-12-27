/**
 * The Flexible plan: a split worked out from your real bills and the income you log, instead of
 * fixed percentages. It changes by itself every time you log income.
 *
 * Income it plans on: your 13-week average, moved a fifth of the way toward how the last two
 * weeks went. One good or slow stretch shifts it a little; it never swings on one paycheck.
 *
 * A week of that income is then shared out in this order:
 *   1. bills that keep you housed, insured and connected, food/gas/health, and debt minimums
 *   2. a little for shopping and savings (FUN_FIRST and SAVE_FIRST of income)
 *   3. subscriptions, which are the easiest to pause
 *   4. whatever's left: day-to-day back up to what you usually spend, then most of the rest to bills you're far behind on, or extra on debt, and the rest to
 *      shopping and savings
 *
 * A bill you're far behind on (its catch-up debt holds BEHIND_COUNT or more missed payments, and
 * it isn't housing or utilities) waits for step 4: the plan can't call money you've not been able
 * to pay for months "covered". What it can't cover is listed in `uncovered`, never hidden.
 */
import { addDays, monthlyEquivalent, toISODate } from './formatters.js';
import { billDebtIds, monthlyMin } from './billDebts.js';
import { unpaidMissed } from './missedBills.js';
import { essentialsFloor } from './essentials.js';

export const FLEX_ID = 'flex';
export const RECENT_WEIGHT = 0.2; // how much the last two weeks move the income it plans on
export const FUN_FIRST = 0.035;   // of income, before subscriptions
export const SAVE_FIRST = 0.02;
export const FUN_MAX = 0.10;      // shopping and savings never grow past these
export const SAVE_MAX = 0.15;
const EXTRA_TO_OWED = 0.6;        // of what's left at the end
export const BEHIND_COUNT = 3;

/** Bills that come before everything else, by name. */
export const HOME_BILL = /\b(rent|mortgage|landlord|housing|apartment|electric|power|water|gas company|utility|utilities|insurance)\b/i;

const WEEKS_PER_MONTH = 52 / 12;
const num = (v) => parseFloat(v) || 0;
const usd = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const isHome = (r) => HOME_BILL.test(r.name || '') || r.category === 'Housing' || r.category === 'Utilities';

/** Active recurring bills and subscriptions, which the plan is built on. */
export const planBills = (state) => (state?.recurringItems || []).filter((r) => r && r.isActive && r.type !== 'income' && num(r.amount) > 0);

/** What a week costs, by how firm it is. All amounts are per week. */
export function weeklyNeeds(state, { today = new Date() } = {}) {
  const debts = (state?.debts || []).filter((d) => num(d.balance) > 0);
  const ids = new Set(debts.map((d) => d.id));
  const out = { firm: 0, subs: 0, debt: 0, bills: [], behind: [], behindDebtIds: new Set(), behindBillIds: new Set() };
  let billsOverMinimums = 0;
  for (const r of planBills(state)) {
    const weekly = monthlyEquivalent(num(r.amount), r.frequency) / WEEKS_PER_MONTH;
    const pays = billDebtIds(r).filter((id) => ids.has(id));
    if (pays.length) {
      // The debts' minimums are counted below; a bill set higher than them adds the difference.
      const mins = debts.filter((d) => pays.includes(d.id)).reduce((s, d) => s + monthlyMin(d), 0) / WEEKS_PER_MONTH;
      billsOverMinimums += Math.max(0, weekly - mins);
      continue;
    }
    // A bill for a debt that's paid off costs nothing now.
    if (billDebtIds(r).length) continue;
    const missed = isHome(r) ? null : unpaidMissed(state, r);
    if (missed && missed.count >= BEHIND_COUNT) {
      out.behindBillIds.add(r.id);
      out.behindDebtIds.add(missed.debt.id);
      out.behind.push({ id: r.id, name: r.name, weekly, monthly: weekly * WEEKS_PER_MONTH, owed: missed.owed });
      continue;
    }
    out[r.type === 'subscription' && !isHome(r) ? 'subs' : 'firm'] += weekly;
    out.bills.push({ name: r.name, weekly, firm: r.type !== 'subscription' || isHome(r) });
  }
  const minimums = debts.filter((d) => !out.behindDebtIds.has(d.id)).reduce((s, d) => s + monthlyMin(d), 0) / WEEKS_PER_MONTH;
  out.debt = minimums + billsOverMinimums;
  out.bills.sort((a, b) => b.firm - a.firm || b.weekly - a.weekly);
  out.essentials = essentialsFloor(state, { today }).perDay * 7;
  out.hasDebts = debts.length > 0;
  return out;
}

/**
 * A payday that came in the last few weeks and hasn't been logged (a Remind me payday waits for
 * you to log it), or null. Until it's logged, a "slow" two weeks may only be missing that pay.
 */
export function unloggedPayday(state, today = new Date()) {
  const t = toISODate(today);
  const from = addDays(t, -28);
  return (state?.recurringItems || []).filter((r) => r?.isActive && r.type === 'income' && r.payMode !== 'info' && r.nextDate >= from && r.nextDate < t)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0] ?? null;
}

/** The income a week it plans on, from incomeAverage's result. */
export function flexIncome(avg, { waiting = false } = {}) {
  const last2 = avg.weekTotals.slice(-2);
  const recent = last2.reduce((s, v) => s + v, 0) / Math.max(1, last2.length);
  // Pay you haven't logged yet doesn't count as a slow stretch.
  const weekly = avg.weeks < 4 || (waiting && recent < avg.weekly) ? avg.weekly : avg.weekly * (1 - RECENT_WEIGHT) + recent * RECENT_WEIGHT;
  return { weekly, recent };
}

/** Shares `income` (a week) out in the order above. Returns dollars per week per part. */
export function allocate(income, needs) {
  let left = Math.max(0, income);
  const take = (n) => { const t = Math.min(left, Math.max(0, n)); left -= t; return t; };
  // Housing and the other firm bills and food come before debt minimums when it can't cover all.
  const everyday = take(needs.essentials);
  const firm = take(needs.firm);
  const debt = take(needs.debt);
  let shopping = take(income * FUN_FIRST);
  let savings = take(income * SAVE_FIRST);
  const subs = take(needs.subs);
  let behind = 0;
  let extra = 0;
  let usualFood = 0;
  if (left > 0) {
    // Step 1 is a lean week; with room to spare it goes back toward a normal one.
    usualFood = take(Math.min((needs.usualEveryday || 0) - needs.essentials, left / 2));
    const spare = left;
    const behindNeed = needs.behind.reduce((s, b) => s + Math.max(b.weekly, 0), 0);
    const owed = needs.behind.reduce((s, b) => s + b.owed, 0);
    shopping += take(Math.min(spare * (1 - EXTRA_TO_OWED) / 2, income * FUN_MAX - shopping));
    savings += take(Math.min(spare * (1 - EXTRA_TO_OWED) / 2, income * SAVE_MAX - savings));
    // The bill you're behind on, then what's owed on it (at most a month's worth more a month).
    behind = take(behindNeed + Math.min(owed, behindNeed));
    if (needs.hasDebts) extra = take(left);
    else savings += take(left);
  }
  return { bills: firm + subs + behind, everyday: everyday + usualFood, shopping, savings, debt: debt + extra, required: debt, firm, subs, behind };
}

const five = (n) => Math.round(n / 5) * 5;

/**
 * The plan for this person right now, or null before there are bills to plan around.
 * `avg` is incomeAverage's result. Returns { id, label, flexible, shares, income, week, usual,
 * reasons, notes, uncovered, waiting (ids of bills and debts it has no money for yet), needs }. `shares` are percentages of any amount that add up to 100,
 * with `minimums`, the part of it that's debt minimums (see splitPaycheck).
 */
export function flexPlan(state, avg, { today = new Date(), everydayMonthly = 0 } = {}) {
  if (!planBills(state).length || !(avg?.weekly > 0)) return null;
  const needs = { ...weeklyNeeds(state, { today }), usualEveryday: everydayMonthly / WEEKS_PER_MONTH };
  const unlogged = unloggedPayday(state, today);
  const income = flexIncome(avg, { waiting: Boolean(unlogged) });
  const week = allocate(income.weekly, needs);
  const usual = allocate(avg.weekly, needs);
  const share = (n) => (n / income.weekly) * 100;
  const shares = {
    bills: share(week.bills), savings: share(week.savings), shopping: share(week.shopping),
    everyday: share(week.everyday), debt: share(week.debt), minimums: share(week.required),
  };

  const must = needs.firm + needs.essentials + needs.debt;
  const reasons = [];
  const diff = income.recent - avg.weekly;
  if (unlogged && diff < 0) {
    const day = new Date(`${unlogged.nextDate}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    reasons.push(`This uses your usual ${usd(avg.weekly)} a week, because your ${day} pay isn’t logged yet. Log it and the plan updates.`);
  } else if (avg.weeks >= 4 && Math.abs(diff) >= avg.weekly * 0.1) {
    const moved = [['shopping', 'shopping'], ['savings', 'savings']]
      .filter(([k]) => five(week[k]) !== five(usual[k]))
      .map(([k, name]) => `${name} is about ${usd(five(week[k]))} a week instead of ${usd(five(usual[k]))}`);
    reasons.push(`Your last two weeks brought in ${usd(income.recent)} a week, ${diff < 0 ? 'less' : 'more'} than your usual ${usd(avg.weekly)}${moved.length ? `, so ${moved.join(' and ')}` : '. Shopping and savings stay about the same'}.`);
  }
  reasons.push(`Rent and other bills, food, gas and debt minimums come first. They take ${usd(must)} of the ${usd(income.weekly)} a week this plans on.`);
  if (must > income.weekly + 0.5) reasons.push(`That’s ${usd(must - income.weekly)} a week more than comes in, so there’s nothing for shopping or savings until income goes up or a payment comes down.`);

  const uncovered = [];
  const subsShort = needs.subs - week.subs;
  if (must <= income.weekly && subsShort > 1) uncovered.push({ id: 'subs', name: 'Subscriptions', short: subsShort * WEEKS_PER_MONTH, text: `Subscriptions are ${usd(subsShort * WEEKS_PER_MONTH)} a month more than this covers. Pausing one closes the gap.` });
  const waiting = new Set();
  let paidBehind = week.behind;
  for (const b of needs.behind) {
    const got = Math.min(paidBehind, b.weekly);
    paidBehind -= got;
    b.covered = got;
    if (b.weekly - got > 1) waiting.add(b.id);
    if (b.weekly - got > 1) uncovered.push({ id: b.id, name: b.name, short: (b.weekly - got) * WEEKS_PER_MONTH, text: `${b.name} (${usd(b.monthly)} a month) ${got > 1 ? `gets ${usd(got * WEEKS_PER_MONTH)} a month so far` : 'isn’t covered yet'}. Ask if they’ll take a smaller payment for now.` });
  }

  // What's owed on them from before waits too, until the plan has money for it.
  if (needs.behind.length && paidBehind < 1) for (const id of needs.behindDebtIds) waiting.add(id);

  const names = needs.bills.slice(0, 2).map((b) => b.name.trim());
  const more = needs.bills.length - names.length;
  const versus = (k) => (five(week[k]) === five(usual[k]) ? null : `${week[k] < usual[k] ? 'down' : 'up'} from ${usd(five(usual[k]))}/wk`);
  const notes = {
    bills: names.length ? `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : 'your recurring bills',
    everyday: `about ${usd(week.everyday / 7)} a day`,
    shopping: versus('shopping') ?? '',
    savings: versus('savings') ?? '',
    debt: week.debt - week.required > 0.5 ? 'minimums + extra' : 'minimums',
  };
  return { id: FLEX_ID, label: 'Flexible', flexible: true, shares, income: income.weekly, recent: income.recent, week, usual, reasons, notes, uncovered, waiting, needs, short: Math.max(0, must - income.weekly) };
}

// ── Spending a bit more ─────────────────────────────────────────────────────────

export const TREAT_SHARE = 0.2; // of what a good week brings in over your usual
export const TREAT_MAX = 60;

/**
 * A good week: the last 7 days brought in more than usual, so a fifth of the extra (up to
 * TREAT_MAX) is yours to spend, once what you have covers the bills due soon.
 * { amount, earned, over, needs } where `needs` is null, 'income' or 'bills'.
 */
export function goodWeek(avg, { cash = null, billsSoon = 0 } = {}) {
  const earned = avg?.weekTotals?.at(-1) ?? 0;
  const over = earned - (avg?.weekly ?? 0);
  const amount = Math.floor(Math.min(TREAT_MAX, Math.max(0, over) * TREAT_SHARE) / 5) * 5;
  if (avg?.weeks < 4 || amount < 5) return { amount: 0, earned, over, needs: 'income' };
  if (cash == null || cash < billsSoon) return { amount: 0, earned, over, would: amount, needs: 'bills' };
  return { amount, earned, over, needs: null };
}

/** What's left of last pay period's spending money moves into this one, up to TREAT_MAX. */
export const carryOver = (allowance, spent) => (spent > 0 ? Math.min(TREAT_MAX, Math.max(0, Math.floor(allowance - spent))) : 0);

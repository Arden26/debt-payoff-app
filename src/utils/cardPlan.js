/**
 * "Pay $300 on my card, then use the card for school": a plan in two steps that has to be judged
 * as a whole. Chat models lose the thread on these (Dec 24 2026: one said yes, then told the
 * person to do the opposite a message later), so the app works it out itself: does the money
 * free enough room on the card, is there time before the bill is due, what does the card owe
 * afterwards and what does that cost, and is anything else more urgent.
 *
 * findCardPlan(text, state, { earlier }) → { card, target, pay, ... } | null
 *   `earlier`: what the person said before in this chat, oldest first, so "should I do that?"
 *   still means the plan.
 * checkCardPlan(plan, state) → the numbers. decideCardPlan → the assistant's answer.
 */
import { aprOn } from './debtCalc.js';
import { debtSchedule } from './debtSchedule.js';
import { debtKind } from './freedom.js';
import { addDays } from './formatters.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(num(n) * 100) / 100;
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };
const usd = (n) => {
  const v = r2(n);
  const show = Math.abs(v % 1) > 0.004 ? 2 : 0;
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: show, maximumFractionDigits: show })}`;
};
const dayText = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const daysTo = (from, to) => Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000);

/** A card payment usually frees up credit within this many days. */
export const CLEAR_DAYS = 3;
/** Pay the bill at least this long before it's due. */
const SAFETY_DAYS = 2;

// ── Understanding the plan ──────────────────────────────────────────────────────

const ALIASES = [[/\bbank of america\b|\bb of a\b|\bboa\b/g, 'bofa'], [/\bamerican express\b/g, 'amex'], [/\bcapital one\b|\bcap one\b/g, 'capitalone']];
/** Words too common in debt names to tell one from another. */
const GENERIC = new Set(['card', 'credit', 'loan', 'debt', 'payment', 'payments', 'pay', 'bill', 'the', 'my', 'and', 'for', 'bank', 'monthly', 'plan', 'account', 'personal', 'visa', 'mastercard']);
const plain = (s) => ALIASES.reduce((t, [re, to]) => t.replace(re, to), String(s || '').toLowerCase().replace(/[’‘]/g, "'")).replace(/[^a-z0-9$.,' ]+/g, ' ');
const wordsOf = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const keyWords = (name) => {
  const all = wordsOf(name).filter((w) => w.length > 2);
  const own = all.filter((w) => !GENERIC.has(w));
  return own.length ? own : all;
};
const named = (list, text) => {
  const said = new Set(wordsOf(text));
  return list.filter((x) => keyWords(x.name).some((w) => said.has(w)));
};

const PAYS = /\b(pay(?:ing|off)?|paid|put(?:ting)?|throw(?:ing)?|knock(?:ing)?|send(?:ing)?|tackle)\b/i;
// "then use it for school", "charge the school payment", "put school on the card"
const CHARGES = /\b(?:then |and )?(?:use|using|charge|charging)\b|\bput(?:ting)?\b(?=[^.?!]{1,60}\bon (?:it|(?:the|that|my) card)\b)/gi;
const NUMBER = /\$?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?/g;
// "card that stands at 500 something", "balance of $540": what's owed, not what they'd pay.
const OWED = /\b(?:stands?|sits?|sitting|is|it's|currently|now) at (?:about |around |like )?\$?\s?[\d,.]+|\b(?:balance(?: is| of)?|owes?|limit(?: is| of)?) (?:about |around |like )?\$?\s?[\d,.]+/gi;

function amountsIn(text) {
  return [...text.matchAll(NUMBER)].map((m) => parseFloat(`${m[1].replace(/,/g, '')}${m[2] || ''}`)).filter((n) => n >= 5);
}

const isCard = (d, state) => d.kind === 'card' || num(d.creditLimit) > 0
  || /\b(card|visa|mastercard|amex|discover)\b/i.test(d.name || '') || safely(() => debtKind(d, state)) === 'card';

/** The plan one message describes, or null. Anything unclear (two cards, no amount) is null. */
function readPlan(text, state) {
  const t = plain(text).replace(OWED, ' ');
  if (!PAYS.test(t)) return null;
  const debts = (state?.debts || []).filter((d) => num(d.balance) > 0.005);
  const bills = (state?.recurringItems || []).filter((r) => r.isActive !== false && r.type !== 'income');
  for (const m of t.matchAll(CHARGES)) {
    const before = t.slice(0, m.index);
    const after = t.slice(m.index + m[0].length);
    const cards = named(debts.filter((d) => isCard(d, state)), before);
    const pay = amountsIn(before)[0];
    if (cards.length !== 1 || !pay) continue;
    const card = cards[0];
    const debt = named(debts.filter((d) => d.id !== card.id), after);
    const bill = debt.length ? [] : named(bills.filter((r) => r.debtId !== card.id), after);
    if (debt.length + bill.length !== 1) continue;
    return { card, target: debt[0] ?? bill[0], targetIsDebt: debt.length === 1, pay, charge: amountsIn(after)[0] ?? null };
  }
  return null;
}

// "Should I do that or do I have more urgent debt?", "does the first plan work?"
const REFERS = [
  /\bshould i (?:still |just )?(?:do|go with|go ahead with|go for|stick (?:with|to)) (?:that|this|it|the plan|my plan)\b/i,
  /\b(?:is|are|do i have|have i got|anything|any|something)\b[^?]*\bmore urgent\b/i,
  /\b(?:does|would|will|is|was) (?:that|this|it|(?:the|my)(?: first)? plan) (?:still )?(?:work|ok(?:ay)?|a good (?:idea|plan)|smart|worth it)\b/i,
  /\b(?:the first|that|my|the|this) plan (?:still )?works?\b/i,
];

/** The plan in this message, or the one it points back to. */
export function findCardPlan(text, state, { earlier = [] } = {}) {
  const now = readPlan(text, state);
  if (now) return now;
  const t = String(text || '').replace(/[’‘]/g, "'");
  if (t.length > 160 || !REFERS.some((re) => re.test(t))) return null;
  const plan = lastPlan(earlier, state);
  if (!plan) return null;
  // They brought up something else ("or pay Klarna?"): that's a comparison for the chat AI.
  const others = (state?.debts || []).filter((d) => d.id !== plan.card.id && d.id !== plan.target.id);
  return named(others, t).length ? null : { ...plan, followUp: true };
}

/** The last plan they described in this chat (their last few messages). */
export function lastPlan(earlier, state) {
  for (const said of [...earlier].slice(-4).reverse()) {
    const plan = readPlan(said, state);
    if (plan) return plan;
  }
  return null;
}

// ── Working it out ──────────────────────────────────────────────────────────────

export function checkCardPlan({ card, target, targetIsDebt, pay, charge }, state, todayIso) {
  const at = new Date(`${todayIso}T12:00:00`);
  const due = targetIsDebt ? safely(() => debtSchedule(target, state, todayIso)) : null;
  const dueDate = targetIsDebt ? due?.dueDate ?? null : target.nextDate || null;
  const amount = r2(charge ?? (targetIsDebt ? due?.amount ?? target.minPayment : target.amount));
  if (!(amount > 0)) return null;
  const balance = num(card.balance);
  const paying = r2(Math.min(pay, balance));
  const limit = num(card.creditLimit);
  const rate = num(safely(() => aprOn(card, at), card.apr));
  const cardDue = safely(() => debtSchedule(card, state, todayIso));
  const roomNow = limit > 0 ? r2(limit - balance) : null;
  const roomAfter = limit > 0 ? r2(limit - balance + paying) : null;
  const endOwed = r2(balance - paying + amount);
  const days = dueDate ? daysTo(todayIso, dueDate) : null;
  return {
    paying, amount, balance, limit, rate, roomNow, roomAfter, endOwed, dueDate, days,
    afterPay: r2(balance - paying),
    fits: roomAfter == null ? null : roomAfter + 0.005 >= amount,
    needsRoom: roomNow == null || roomNow + 0.005 < amount,
    interest: r2((amount * rate) / 1200),
    cardMin: cardDue ? r2(cardDue.amount) : 0,
    cardDueDate: cardDue?.dueDate ?? null,
  };
}

/** Bills they're behind on, leaving out the two in the plan. */
function urgentFirst(plan, missed) {
  const mine = new Set([plan.card.id, plan.target.id]);
  return (missed || []).filter((m) => !mine.has(m.id) && !mine.has(m.item?.id) && !mine.has(m.item?.debtId));
}

/** `missed`: findMissedBills(state). Returns the assistant's answer, or null. */
export function decideCardPlan(plan, state, { todayIso, missed = [] }) {
  const c = checkCardPlan(plan, state, todayIso);
  if (!c) return null;
  const card = plan.card.name;
  const bill = plan.target.name;
  const behind = urgentFirst(plan, missed);
  const late = c.days != null && c.days < 0;
  const noTime = c.days != null && c.needsRoom && c.days < 2;
  const tight = c.days != null && c.needsRoom && c.days < CLEAR_DAYS + SAFETY_DAYS;
  const chargeBy = c.dueDate && !late ? (c.days > SAFETY_DAYS ? addDays(c.dueDate, -SAFETY_DAYS) : todayIso) : null;

  const lines = [
    [`${card} now`, usd(c.balance)],
    [`After paying ${usd(c.paying)}`, usd(c.afterPay)],
    ...(c.roomAfter != null ? [['Room on the card then', usd(Math.max(0, c.roomAfter))]] : []),
    [`${bill} payment`, `${usd(c.amount)}${c.dueDate ? `, due ${dayText(c.dueDate)}` : ''}`],
    ['Card owes at the end', usd(c.endOwed)],
    ...(c.rate > 0 ? [[`Interest on that ${usd(c.amount)}`, `about ${usd(c.interest)} a month at ${r2(c.rate)}%`]] : []),
    ['Cash back at 1 to 2%', `${usd(c.amount * 0.01)} to ${usd(c.amount * 0.02)}`],
  ];
  const base = { kind: 'cardPlan', lines };

  let urgent = behind.length
    ? `One thing comes first: you’re ${usd(behind[0].owed)} behind on ${behind[0].name}, so catch that up before starting this.`
    : 'You have no missed bills in the app, so nothing else has to jump ahead of it.';
  if (behind.length > 1) urgent = urgent.replace('One thing comes first', `${behind.length} bills come first, starting here`);

  if (late || noTime) {
    return {
      ...base, verdict: 'no',
      text: `There isn’t time for that plan: ${bill} ${late ? `was due ${dayText(c.dueDate)}` : `is due ${dayText(c.dueDate)}`}, and a card payment can take up to ${CLEAR_DAYS} business days to free up credit. Pay ${bill} directly first, then put what’s left on ${card}. ${urgent}`,
    };
  }
  if (c.fits === false) {
    const missing = r2(c.amount - c.roomAfter);
    return {
      ...base, verdict: 'no',
      text: `Not as it stands: paying ${usd(c.paying)} leaves ${usd(Math.max(0, c.roomAfter))} of room on ${card}, and the ${bill} payment is ${usd(c.amount)}. It works if you pay ${usd(missing)} more on the card first, or cover that ${usd(missing)} of ${bill} another way. ${urgent}`,
    };
  }

  const opener = c.fits == null ? 'That plan can work, if the card has the room.' : tight ? 'That plan works, but it’s tight.' : 'Yes, that plan works.';
  const time = c.dueDate ? ` ${bill} isn’t due until ${dayText(c.dueDate)}, so you have ${c.days} day${c.days === 1 ? '' : 's'} to do both steps.` : '';
  const steps = [
    {
      id: 'pay', title: `Pay ${card} today`, amount: c.paying,
      detail: `It drops from ${usd(c.balance)} to ${usd(c.afterPay)}.${c.cardMin > 0 && c.paying + 0.005 < c.cardMin ? ` Its minimum is ${usd(c.cardMin)}, so make sure you pay at least that.` : ''}`,
    },
    {
      id: 'room', title: c.fits == null ? 'Check the available credit' : `Check the card shows ${usd(c.roomAfter)} of room`,
      detail: `${c.fits == null ? `The app doesn’t have this card’s limit. It needs ${usd(c.amount)} free. ` : ''}Payments usually take 1 to ${CLEAR_DAYS} business days to show.`,
    },
    {
      id: 'charge', title: `Put ${bill} on the card${chargeBy ? ` by ${dayText(chargeBy)}` : ''}`, amount: c.amount,
      detail: 'First check that they take cards and what the fee is. A fee above your cash back rate cancels it out.',
    },
  ];
  const catches = c.rate > 0
    ? `The catch: the ${usd(c.amount)} moves to the card, which ends up owing ${usd(c.endOwed)}. At ${r2(c.rate)}% that ${usd(c.amount)} costs about ${usd(c.interest)} a month, against ${usd(c.amount * 0.01)} to ${usd(c.amount * 0.02)} of cash back, so it only pays off if you clear it fast.`
    : `The ${usd(c.amount)} moves to the card, which ends up owing ${usd(c.endOwed)}.`;
  return {
    ...base, verdict: behind.length || tight || c.fits == null ? 'tight' : 'yes',
    text: `${opener}${time} ${urgent}\n\n${catches}`,
    // Asked again, the steps are already on screen just above.
    steps: plan.followUp ? [] : steps,
  };
}

/** The same check as short fields, so the chat AI keeps to it in messages the app can't answer itself. */
export function cardPlanForAi(plan, state, todayIso) {
  const c = plan && checkCardPlan(plan, state, todayIso);
  if (!c) return null;
  return {
    step1: `pay ${c.paying} on ${plan.card.name}`,
    step2: `then charge ${c.amount} for ${plan.target.name} to that card`,
    billDue: c.dueDate, daysToDoBoth: c.days,
    cardBalanceAfterStep1: c.afterPay, roomOnCardAfterStep1: c.roomAfter, chargeFits: c.fits,
    cardOwesAtEnd: c.endOwed, interestPerMonthOnCharge: c.interest,
    cashBackLow: r2(c.amount * 0.01), cashBackHigh: r2(c.amount * 0.02),
  };
}

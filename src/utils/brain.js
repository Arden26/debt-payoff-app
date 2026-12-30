/**
 * The money brain: the assistant's own on-phone decision maker. No download, no server, no AI:
 * it understands a handful of decision questions ("can I afford $200 on shoes?", "I got $500,
 * where should it go?", "pay off my card or save?", "what if I paid $100 more a month?",
 * "which debt first?", "what should I do next?") and answers them by trying the options with the
 * app's own maths (buildFreedom, windfallWhatIf, simulatePayoff, compareStrategies...), so every
 * number matches the pages and every answer shows how it was worked out.
 *
 * Why code and not a small language model: small models get sums and multi-step plans wrong,
 * and on iPhone Safari a model big enough to chat can make the tab reload mid-answer. The big
 * chat AI is still there for everything else, and gets the brain's ranked moves as facts.
 *
 * Recognising the question: patterns, then a tiny model trained on the phone (intentModel.js).
 * The model only picks which question it is; every answer and number still comes from this code.
 *
 * thinkLocally(text, state) → { kind, verdict, text, lines, steps, proposals } | null
 *   verdict: 'yes' | 'tight' | 'no' | 'info'
 *   lines:   [label, value] rows ("How I worked it out")
 *   steps:   ranked moves for spare money / next moves: { title, amount?, detail }
 *   proposals: raw assistant proposals (prepareProposal turns them into confirm-first cards)
 */
import { buildFreedom } from './freedom.js';
import { classify } from './intentModel.js';
import { simulatePayoff, aprOn, getPriorityOrder, STRATEGIES, STRATEGY_LABELS } from './debtCalc.js';
import { compareStrategies, whatIfExtra, underwaterDebts } from './strategyCompare.js';
import { debtBudget } from './insights.js';
import { findMissedBills } from './missedBills.js';
import { windfallWhatIf, debtKind } from './freedom.js';
import { findCardPlan, lastPlan, decideCardPlan, cardPlanForAi } from './cardPlan.js';
import { isOwed } from './owed.js';
import { whatToCut, cutWorth } from './cuts.js';
import { toISODate } from './formatters.js';

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const iso = (d) => (typeof d === 'string' ? d.slice(0, 10) : toISODate(d));
const safely = (fn, fallback = null) => { try { return fn(); } catch { return fallback; } };

/** What a savings account pays, roughly: a debt below this costs less than saving earns. */
export const SAVINGS_RATE = 4;
/** Above this rate, paying the debt down clearly beats saving (once the starter fund is full). */
export const PAY_DEBT_ABOVE = 8;

export function usd(n, cents = false) {
  const v = num(n);
  const show = cents || (Math.abs(v) < 100 && Math.abs(v % 1) > 0.004);
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: show ? 2 : 0, maximumFractionDigits: show ? 2 : 0 });
  return `${v < 0 ? '−' : ''}$${s}`;
}
const dayText = (d) => (d ? new Date(`${iso(d)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pct = (n) => `${Math.round(num(n) * 100) / 100}%`;

// ── Understanding the question ──────────────────────────────────────────────────

const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?`;
const DOLLAR_RE = new RegExp(String.raw`\$\s?${NUM}\s*(k\b)?|${NUM}\s*(k\b|dollars?\b|bucks\b|usd\b)`, 'i');
const BARE_RE = new RegExp(String.raw`(?:^|\s)${NUM}(?=\s|$|[?.!,])`);

/** The first dollar amount in a message ("$1,200", "300 dollars", "$1.5k"), or null. */
export function amountIn(text) {
  const t = String(text || '');
  const m = DOLLAR_RE.exec(t);
  if (m) {
    const whole = m[1] ?? m[4];
    const frac = m[2] ?? m[5];
    const k = m[3] || /^k$/i.test(m[6] || '');
    const v = parseFloat(`${whole.replace(/,/g, '')}${frac ? `.${frac}` : ''}`);
    return Number.isFinite(v) && v > 0 ? (k ? v * 1000 : v) : null;
  }
  return null;
}
function bareAmountIn(text) {
  const m = BARE_RE.exec(String(text || ''));
  if (!m) return null;
  const v = parseFloat(`${m[1].replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`);
  return Number.isFinite(v) && v >= 5 ? v : null;
}

const STOP_AFTER = String.raw`(?=\s+(?:this|next|today|tonight|tomorrow|right now|now|before|until|by|at|for|on|in)\b|\s*[?.!,]|\s*$)`;
const WHAT_RES = [
  // "afford $200 on shoes", "spend $80 for a dinner out"
  new RegExp(String.raw`\$?\s?[\d,.]+k?\s*(?:dollars?|bucks)?\s+(?:on|for)\s+(?:a |an |the |some |new |my )?([a-z][a-z' -]{1,30}?)${STOP_AFTER}`, 'i'),
  // "afford a new laptop for $800", "buy concert tickets at $150"
  /\b(?:afford|buy|get|getting|buying)\s+(?:a |an |the |some |new |my )?([a-z][a-z' -]{1,30}?)\s+(?:for|at|that costs?|costing)\s+\$?\d/i,
  // "afford new tires ($600)"
  /\b(?:afford|buy|get)\s+(?:a |an |the |some |new |my )?([a-z][a-z' -]{1,30}?)\s*\(/i,
];
const NOT_A_THING = /^(it|this|that|one|something|anything|them|me|to|more|extra|spending|spend)$/i;

/** What they want to buy, if they said ("shoes", "a new laptop" → "new laptop"). */
export function thingIn(text) {
  for (const re of WHAT_RES) {
    const m = re.exec(String(text || ''));
    const w = m?.[1]?.trim().replace(/\s+/g, ' ');
    if (w && !NOT_A_THING.test(w) && !/\d/.test(w)) return w;
  }
  return null;
}

const PERIOD_MONTHLY = [
  [/\b(a|per|each|every)\s+week\b|\bweekly\b/i, 52 / 12],
  [/\b(a|per|each|every)\s+(pay ?check|payday|pay period)\b/i, 'paycheck'],
  [/\b(a|per|each|every)\s+month\b|\bmonthly\b|\/\s?mo\b/i, 1],
];

const INTENTS = [
  // "Should I cancel Netflix?" "Could I get cheaper internet?" Only when it names something in the app.
  ['cancel', /\b(should|can|could) (i|we) (just )?(cancel|pause|drop|get rid of|stop paying)\s+(?!it\b|that\b|this\b|something|anything)[a-z]/i],
  ['cheaper', /^(?!.*\$?\d).*\b(cheaper|better deal|better price|lower (price|bill))\b/i],
  // "Pay off my card or save?" "Should I save or pay down debt?"
  ['payOrSave', /\b(pay(ing)?\s+(off|down|extra|more|early)|pay\s+(it|them|my\s+\w+(\s+\w+)?)\s+(off|down|early))\b[^?]*\b(or|vs\.?|versus|instead of)\b[^?]*\b(sav(e|ing|ings)|emergency fund|invest)|\b(sav(e|ing|ings)|emergency fund)\b[^?]*\b(or|vs\.?|versus|instead of)\b[^?]*\b(pay|debt)/i],
  // "What if I paid $100 more a month?" "If I put an extra $50 a week on debt"
  ['extra', /\b(what if|if i|could i|should i)\b[^?]*\b(more|extra|additional)\b[^?]*\b(a|per|each|every)\s+(month|week|pay ?check|payday)\b|\b(an? )?extra\s+\$?\d[^?]*\b(a|per|each|every)\s+(month|week|pay ?check)\b/i],
  // "I got $500, where should it go?" "What should I do with my $1,200 tax refund?"
  ['spare', /\b(what (should|do|can) i do with|where should (it|this|that|the|my|i put)|best (use|place|way to use) (of|for)|how should i (use|spend|split)|what to do with)\b|\b(got|have|received|getting|get|came into|found|won|saved up)\b[^?]*\b(extra|spare|left ?over|bonus|refund|tax refund|windfall|gift|stimulus|tips|overtime)\b|\b(bonus|refund|windfall|extra money|spare money|left ?over money)\b[^?]*\b(where|what|should|go|put|use)\b/i],
  // "Can I afford $200 on shoes?" "Should I buy a $900 laptop?"
  ['afford', /\b(can|could|should) i\s+(afford|buy|get|spend|splurge|order|book|treat)\b|\bafford\b|\b(is it|would it be) (ok(ay)?|fine|smart|a good idea|wise) to (buy|spend|get|order|book)\b|\bcan i (do|swing|manage)\b/i],
  // "Which debt should I pay first?" "Snowball or avalanche?"
  ['whichDebt', /\bwhich (debt|card|loan|one)\b[^?]*\b(first|pay|focus|attack|tackle|next)\b|\b(what|which)\b[^?]*\b(debt|card|loan)\b[^?]*\b(pay|tackle|focus on|attack)\b[^?]*\bfirst\b|\b(snowball|avalanche)\b[^?]*\b(or|vs\.?|versus|better)\b/i],
  // "Where can I cut costs?" "Which subscriptions should I cancel?" "How can I save money?"
  ['cut', /\b(where|what|which|how)\b[^?]*\b(can|could|should|do) (i|we)\b[^?]*\b(cut( back| down)?|trim|spend less|save (some |more )?money(?! (for|on)\b)|save more(?! (for|on)\b)|lower my bills)\b|\b(what|which)\b[^?]*\b(can|could|should|would) (i|we|you) (cut|cancel|get rid of)\b|\b(help me|ways to|places to|how to) (cut|trim|spend less|save (some |more )?money(?! (for|on)\b))/i],
  // "What should I do next?" "Any advice?" "How can I do better?"
  ['next', /\bwhat should i (do|focus on|work on)( next| now| first| today| this week)?\b|\b(next|best) (move|step)s?\b|\b(any|some|give me) (advice|tips?|recommendations?|suggestions?)\b|\bhow (can|do) i (do better|improve)\b|\bwhat('s| is) my (next|best) move\b|\brecommend\b/i],
];

/** Which decision a message asks for, with the amount and thing it names. Null: not one of ours. */
export function parseAsk(text, { patternsOnly = false } = {}) {
  const t = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!t || t.length > 220) return null;
  // Telling us to add or change something is the assistant's job, not a decision.
  if (/^\s*(please\s+)?(add|log|record|remove|delete|cancel|change|update|set|rename|mark)\b/i.test(t)) return null;
  // The patterns first; wording they don't cover goes to the small trained model (intentModel.js).
  const kind = INTENTS.find(([, re]) => re.test(t))?.[0] ?? (patternsOnly ? null : modelKind(t));
  if (!kind) return null;
  const amount = amountIn(t) ?? (kind === 'afford' || kind === 'spare' || kind === 'extra' ? bareAmountIn(t) : null);
  if (kind === 'afford' && amount == null) return null; // "can I afford rent?" needs the AI
  // "I paid 60 for groceries. Can I afford $200 shoes?": two amounts, one already spent
  // (spendingReport.js takes out the plain cases first).
  if (kind === 'afford' && /\b(spent|paid|bought)\b[^?]*\d/i.test(t)) return null;
  const out = { kind, amount, thing: kind === 'afford' ? thingIn(t) : null, ...(kind === 'cancel' || kind === 'cheaper' ? { said: t } : {}) };
  if (kind === 'extra') {
    if (amount == null) return null;
    out.per = PERIOD_MONTHLY.find(([re]) => re.test(t))?.[1] ?? 1;
  }
  return out;
}

/** How sure the model must be before the brain answers instead of the chat AI. */
const MODEL_SURE = 0.85;

/** Asking for a change ("I cancelled Spotify, delete that charge") is the assistant's job. */
const CHANGE_WORDS = /\b(log|record|remove|delete|cancel+(l?ed)?|update|rename|mark|undo)\b/i;

function modelKind(text) {
  // A long message or one with several parts says more than one short decision question.
  if (text.length > 90 || CHANGE_WORDS.test(text) || (text.match(/\d[\d,.]*/g)?.length ?? 0) > 1) return null;
  const { kind, confidence } = classify(text);
  return kind !== 'other' && confidence >= MODEL_SURE ? kind : null;
}

// ── The app's numbers, once ─────────────────────────────────────────────────────

function context(state, today) {
  const todayIso = iso(today);
  const f = safely(() => buildFreedom(state, { today: todayIso }));
  const debts = (state?.debts || []).filter((d) => num(d.balance) > 0.005);
  const strategy = state?.settings?.debtStrategy || STRATEGIES.AVALANCHE;
  const budget = safely(() => debtBudget(state.settings, state.debts), 0);
  const rated = debts.map((d) => ({ ...d, rate: num(safely(() => aprOn(d, new Date(`${todayIso}T12:00:00`)), d.apr)), kind: safely(() => debtKind(d, state), 'loan') }))
    .sort((a, b) => b.rate - a.rate || num(a.balance) - num(b.balance));
  return { todayIso, f, debts, rated, strategy, budget };
}

/** Money free until payday after bills, set-asides and the essentials floor (what extras come out of). */
function spareUntilPayday(f) {
  const s = f?.safe;
  if (!s || s.status === 'none') return null;
  const floor = num(s.floor?.perDay) * num(s.days);
  const base = s.fromMoney ?? s.fromPlan;
  if (!base) return null;
  return { spare: base.total - floor, base, floor, days: s.days, fromMoney: Boolean(s.fromMoney) };
}

// ── 1. Can I afford it? ─────────────────────────────────────────────────────────

/** What Safe to spend holds back by choice this paycheck (starter fund, extra debt, savings, planned saving). */
const VOLUNTARY = /^(Starter fund|Extra for debt|Savings|Set aside for planned)/;
function voluntaryHolds(base) {
  return (base?.lines || []).filter((l) => VOLUNTARY.test(l.label) && l.amount < 0).reduce((s, l) => s - l.amount, 0);
}

function decideAfford(state, { amount, thing }, ctx) {
  const { f, rated } = ctx;
  const name = thing ? thing.replace(/^(a|an|the)\s+/i, '') : null;
  const it = name ? `${name} (${usd(amount)})` : usd(amount);
  const room = spareUntilPayday(f);
  if (!room) {
    return {
      kind: 'afford', verdict: 'info',
      text: 'I can’t weigh that yet: I don’t know what you have or when you’re next paid. Set your money on hand on the Plan page, or log a paycheck, and ask me again.',
      lines: [],
    };
  }
  const pay = f.payday;
  const days = room.days;
  const until = pay?.date ? `until payday on ${dayText(pay.date)}` : `for the next ${plural(days, 'day')}`;
  const afterSpare = room.spare - amount;
  const perDayAfter = room.base.total - amount;
  const low = f.forecast?.ready ? f.forecast.low : null;
  const lowAfter = low ? low.balance - amount : null;
  const lines = [
    ...room.base.lines.map((l) => [l.label, usd(l.amount)]),
    [`Essentials until payday (${usd(f.safe.floor?.perDay)} a day)`, usd(-room.floor)],
    ['Spare until payday', usd(room.spare)],
    [name ? `The ${name}` : 'This', usd(-amount)],
    ['Left over', usd(afterSpare)],
  ];
  if (lowAfter != null) lines.push([`Lowest balance ahead (${dayText(low.date)})`, `${usd(low.balance)} → ${usd(lowAfter)}`]);

  let verdict;
  let text;
  const goesNegative = lowAfter != null && lowAfter < 0;
  if (room.spare < 0 && room.fromMoney) {
    verdict = 'no';
    text = `Not right now. Before ${name ? `the ${name}` : 'this'}, you’re already ${usd(-room.spare)} short ${until} once bills and essentials are covered. Ask me “what should I do next?” for what to sort out first.`;
  } else if (afterSpare >= 0 && !goesNegative) {
    const tight = afterSpare < Math.max(25, room.spare * 0.35);
    verdict = tight ? 'tight' : 'yes';
    text = tight
      ? `Yes, but only just. ${it} uses most of what’s spare ${until}: you’d have ${usd(Math.max(0, perDayAfter / days))} a day for everything else after it.`
      : `Yes. After ${it} you’d still have ${usd(afterSpare)} spare ${until}, and every bill before then is already covered.`;
  } else if (!goesNegative && room.fromMoney && -afterSpare <= voluntaryHolds(room.base)) {
    // Short only because of this paycheck's savings / extra-debt set-asides: your call.
    verdict = 'tight';
    text = `Only by dipping into what this paycheck sets aside for savings or extra debt: you’d be ${usd(-afterSpare)} short ${until} otherwise. Bills and essentials stay covered either way.`;
  } else {
    verdict = 'no';
    const short = goesNegative ? Math.max(-afterSpare, -lowAfter) : -afterSpare;
    text = goesNegative && afterSpare >= 0
      ? `Not yet. It fits today, but your balance would dip to ${usd(lowAfter)} around ${dayText(low.date)} when bills come out. Waiting for payday${pay?.date ? ` on ${dayText(pay.date)}` : ''} avoids that.`
      : `Not before payday: you’d be ${usd(short)} short ${until} after bills and essentials.`;
  }

  // What else that money could do: the debt that costs the most.
  const top = rated.find((d) => d.rate >= PAY_DEBT_ABOVE);
  if (top && amount >= 50) {
    const w = safely(() => windfallWhatIf(state, amount, { debtId: top.id, today: ctx.todayIso }));
    if (w?.interestSaved >= 10) lines.push([`Or on ${top.name} (${pct(top.rate)})`, `saves about ${usd(w.interestSaved)} interest`]);
  }

  const proposals = [];
  if (verdict === 'no' && amount >= 100 && room.spare >= 0) {
    // Save for it instead: Planned expenses works out the per-paycheck amount.
    text += ` If you still want it, I can add it to Planned expenses so a little comes out of each paycheck until it’s covered.`;
    proposals.push({ kind: 'add_planned', name: name ? name.replace(/^\w/, (c) => c.toUpperCase()) : 'Purchase', amount, urgency: 'later', plan: 'save' });
  } else if (amount >= 100 && top) {
    const w = safely(() => windfallWhatIf(state, amount, { debtId: top.id, today: ctx.todayIso }));
    if (w?.interestSaved >= 25) text += ` Worth knowing: the same ${usd(amount)} on ${top.name} would save about ${usd(w.interestSaved)} in interest.`;
  }
  return { kind: 'afford', verdict, text, lines, proposals };
}

// ── 2. I have spare money: where should it go? ──────────────────────────────────

/**
 * The best uses of `amount`, in order, each filled before the next: running out before payday,
 * bills you're behind on, the starter fund, urgent or late planned expenses, the debt that costs
 * the most, then savings. A 0% debt or one cheaper than savings never beats saving.
 */
export function allocate(state, amount, { today = new Date() } = {}, ctx = context(state, today)) {
  const { f, rated, todayIso } = ctx;
  let left = Math.max(0, num(amount));
  const steps = [];
  const take = (want, step) => {
    const put = Math.min(left, Math.max(0, want));
    if (put < 0.5) return;
    left -= put;
    steps.push({ ...step, amount: Math.round(put * 100) / 100 });
  };

  // Bills you're behind on first. The forecast already counts them as due today, so what goes
  // to them also shrinks the gap before payday.
  let caughtUp = 0;
  for (const m of safely(() => findMissedBills(state, { today: todayIso }), [])) {
    const before = left;
    take(m.owed, {
      id: `behind:${m.id}`, title: `Catch up on ${m.name}`,
      detail: `${plural(m.count, 'payment')} missed since ${dayText(m.since)}. Being behind costs late fees and can hurt your credit, so it comes first.`,
    });
    caughtUp += before - left;
  }

  const warn = f?.forecast?.ready ? f.forecast.warning : null;
  if (warn && warn.short - caughtUp > 0.5) {
    const gap = warn.short - caughtUp;
    take(gap, {
      id: 'short', title: 'Cover the gap before payday',
      detail: `Otherwise you’d run ${usd(gap)} short around ${dayText(warn.date)}${warn.bill && !caughtUp ? `, when ${warn.bill.name} comes out` : ''}.`,
    });
  }

  const fund = f?.starter;
  if (fund && fund.first && fund.gap > 0.5) {
    take(fund.gap, {
      id: 'starter', title: 'Starter emergency fund',
      detail: `${usd(fund.saved)} of ${usd(fund.target)} so far. With a cushion, a surprise bill doesn’t go on a card.`,
    });
  }

  for (const p of f?.planned?.items || []) {
    if (p.gap <= 0.5 || !(p.status === 'late' || p.urgency === 'urgent' || (p.dated && p.status === 'due'))) continue;
    take(p.gap, {
      id: `planned:${p.id}`, title: `${p.name} (planned)`,
      detail: p.status === 'late' ? 'It’s past the date you needed it by.' : `It’s ${p.urgency === 'urgent' ? 'urgent' : 'due soon'}, and saving for it now avoids borrowing later.`,
    });
  }

  // Debt: the highest rate first (that's what saves the most), down to the savings rate.
  for (const d of rated) {
    if (left < 0.5) break;
    if (d.rate <= SAVINGS_RATE) continue;
    const before = left;
    const put = Math.min(left, num(d.balance));
    const w = safely(() => windfallWhatIf(state, put, { debtId: d.id, today: todayIso }));
    take(put, {
      id: `debt:${d.id}`, title: `Pay down ${d.name}`,
      detail: [
        `At ${pct(d.rate)} it costs you the most`,
        w?.interestSaved ? `; this saves about ${usd(w.interestSaved)} in interest` : '',
        put >= num(d.balance) - 0.5 ? ' and pays it off' : '',
        w?.monthsSooner ? `, ${plural(w.monthsSooner, 'month')} sooner debt-free` : '',
        '.',
      ].join(''),
      interestSaved: w?.interestSaved ?? null,
    });
    if (left === before) break;
  }

  if (left >= 0.5) {
    const goal = (state?.savingsGoals || []).find((g) => !g.starter && num(g.targetAmount) > num(g.currentAmount));
    take(left, goal
      ? { id: `goal:${goal.id}`, title: `Savings: ${goal.name}`, detail: `${usd(num(goal.targetAmount) - num(goal.currentAmount))} still to go on that goal.` }
      : { id: 'save', title: 'Keep it as savings', detail: rated.length ? 'Your debts left cost less than savings earn, so saving wins.' : 'Nothing urgent needs it: a bigger cushion is the best use.' });
  }
  return steps;
}

function decideSpare(state, { amount }, ctx) {
  if (amount == null) {
    const room = spareUntilPayday(ctx.f);
    if (!room || room.spare < 5) {
      return { kind: 'spare', verdict: 'info', text: 'Tell me the amount (for example “I got $500, where should it go?”) and I’ll work out the best use for it.', lines: [] };
    }
    amount = Math.floor(room.spare);
    const steps = allocate(state, amount, {}, ctx);
    return {
      kind: 'spare', verdict: 'info',
      text: `You have about ${usd(amount)} spare until payday after bills and essentials. Here’s where it does the most good:`,
      steps,
      lines: [],
    };
  }
  const steps = allocate(state, amount, {}, ctx);
  const first = steps[0];
  const text = steps.length === 1
    ? `Put all ${usd(amount)} toward ${first.title.charAt(0).toLowerCase()}${first.title.slice(1)}. ${first.detail}`
    : `Here’s where ${usd(amount)} does the most good, in order:`;
  return { kind: 'spare', verdict: 'info', text, steps: steps.length === 1 ? [] : steps, lines: [], note: 'Assumes this money isn’t already in the balance the app knows about.' };
}

// ── 3. Pay off debt or save? ────────────────────────────────────────────────────

function decidePayOrSave(state, _ask, ctx) {
  const { f, rated } = ctx;
  const fund = f?.starter;
  const top = rated[0];
  const lines = [];
  if (fund) lines.push(['Starter fund', `${usd(fund.saved)} of ${usd(fund.target)}`]);
  if (top) lines.push([`Costliest debt: ${top.name}`, `${pct(top.rate)} on ${usd(top.balance)}`]);
  lines.push(['A savings account pays about', `${SAVINGS_RATE}%`]);

  if (!top) return { kind: 'payOrSave', verdict: 'info', text: 'You don’t have any debts in the app, so save. Fill the starter fund first, then your other goals.', lines };
  if (fund && fund.gap > 0.5) {
    return {
      kind: 'payOrSave', verdict: 'info', lines,
      text: `Save first, until the starter fund has ${usd(fund.target)} (${usd(fund.gap)} to go). Without that cushion, the next surprise lands on a card at ${pct(Math.max(top.rate, 20))} or so and undoes your progress. Once it’s full, put extra money on ${top.name}.`,
    };
  }
  const per100 = Math.round(top.rate);
  if (top.rate >= PAY_DEBT_ABOVE) {
    return {
      kind: 'payOrSave', verdict: 'info', lines,
      text: `Pay down ${top.name}. Every $100 off it saves about $${per100} a year in interest, guaranteed, while $100 saved earns about $${SAVINGS_RATE}. Your starter fund is in place, so you’re covered for surprises.`,
    };
  }
  if (top.rate > SAVINGS_RATE) {
    return {
      kind: 'payOrSave', verdict: 'info', lines,
      text: `It’s close. ${top.name} at ${pct(top.rate)} costs a bit more than savings earn, so paying it wins slightly, but a bigger cushion is worth a lot too. Splitting extra money half and half is a fine choice.`,
    };
  }
  return {
    kind: 'payOrSave', verdict: 'info', lines,
    text: `Save. ${top.name} at ${pct(top.rate)} costs less than a savings account pays, so keep paying the minimum and grow your savings instead.`,
  };
}

// ── 4. What if I paid more each month? ──────────────────────────────────────────

function decideExtra(state, { amount, per }, ctx) {
  const { debts, budget, strategy, f } = ctx;
  if (!debts.length) return { kind: 'extra', verdict: 'info', text: 'You don’t have any debts in the app, so that would all go to savings.', lines: [] };
  const factor = per === 'paycheck' ? (365 / 12) / (f?.payday?.cadence?.days || 14) : per;
  const monthly = Math.round(amount * factor * 100) / 100;
  const base = safely(() => simulatePayoff(debts, budget, strategy));
  const [w] = safely(() => whatIfExtra(debts, budget, strategy, [monthly]), []);
  if (!base || !w) return null;
  const lines = [
    ['Paying now', `${usd(budget)} a month`],
    ['With the extra', `${usd(budget + monthly)} a month`],
    ['Debt-free', base.neverEnds ? `never → ${w.never ? 'still never' : w.payoffDate}` : `${base.payoffDate} → ${w.payoffDate}`],
    ['Interest saved', usd(w.interestSaved)],
  ];
  const room = spareUntilPayday(f);
  let text = base.neverEnds
    ? (w.never ? `Even with ${usd(monthly)} more a month the interest still outpaces your payments. It needs more than that, or a lower rate.` : `That changes everything: right now the interest outpaces your payments, and with ${usd(monthly)} more a month you’d be debt-free by ${w.payoffDate}.`)
    : `You’d be debt-free by ${w.payoffDate}, ${plural(w.monthsSaved, 'month')} sooner, and pay about ${usd(w.interestSaved)} less interest.`;
  if (per !== 1) text = `${usd(amount)} a ${per === 'paycheck' ? 'paycheck' : 'week'} is about ${usd(monthly)} a month. ${text}`;
  if (room && room.fromMoney && room.spare < 0) text += ' Heads up: money is tight before this payday, so start after it.';
  const proposals = [{ kind: 'set_extra_debt', amount: Math.round(num(state?.settings?.extraDebtPayment) + monthly) }];
  return { kind: 'extra', verdict: 'info', text, lines, proposals };
}

// ── 5. Which debt first? ────────────────────────────────────────────────────────

function decideWhichDebt(state, _ask, ctx) {
  const { debts, budget, strategy, rated } = ctx;
  if (!debts.length) return { kind: 'whichDebt', verdict: 'info', text: 'You don’t have any debts in the app.', lines: [] };
  if (debts.length === 1) return { kind: 'whichDebt', verdict: 'info', text: `There’s only ${debts[0].name}, so everything extra goes there.`, lines: [] };
  const cmp = safely(() => compareStrategies(debts, budget));
  const rec = cmp?.recommendation;
  const recStrategy = rec?.strategy ?? STRATEGIES.AVALANCHE;
  const order = safely(() => getPriorityOrder(debts.map((d) => ({ ...d, balance: num(d.balance), apr: num(aprOn(d)), minPayment: num(d.minPayment) })), recStrategy), []);
  const first = order[0];
  const lines = (cmp?.rows || []).filter((r) => r.strategy !== STRATEGIES.CUSTOM).map((r) => [
    STRATEGY_LABELS[r.strategy] ?? r.strategy,
    r.never ? 'never finishes' : `${r.payoffDate}, ${usd(r.interest)} interest`,
  ]);
  if (!first) return null;
  const rate = rated.find((d) => d.id === first.id)?.rate;
  let text;
  if (rec?.kind === 'never') text = `Your payments don’t cover the interest yet, so the order matters less than paying more. Start with ${first.name}${rate ? ` (${pct(rate)})` : ''}, the costliest.`;
  else if (rec?.kind === 'snowball-cheap') text = `${first.name} first: it’s the smallest, so you clear a debt ${plural(rec.winGap, 'month')} sooner, and it only costs about ${usd(rec.interestGap)} more interest than going by rate.`;
  else if (rec?.kind === 'same') text = `${first.name} first. Every order finishes at the same time with the same interest here, so pick whichever keeps you going.`;
  else text = `${first.name} first: at ${pct(rate)} it costs the most${rec?.interestGap > 0 ? `, and going by rate saves about ${usd(rec.interestGap)} versus smallest-first` : ''}. Pay the minimums on the rest and every extra dollar here.`;
  if (strategy !== recStrategy && strategy !== STRATEGIES.CUSTOM) text += ` Your plan is set to ${(STRATEGY_LABELS[strategy] ?? strategy).toLowerCase()} right now; you can switch it on the Debt page.`;
  return { kind: 'whichDebt', verdict: 'info', text, lines };
}

// ── 6. What should I do next? ───────────────────────────────────────────────────

/**
 * The few things that matter most right now, most important first. Also sent to the chat AI
 * (facts.moves) so its advice starts from the same priorities.
 */
export function nextMoves(state, { today = new Date() } = {}, ctx = context(state, today)) {
  const { f, rated, todayIso, debts } = ctx;
  const moves = [];
  const missed = safely(() => findMissedBills(state, { today: todayIso }), []);
  for (const m of missed.slice(0, 2)) {
    moves.push({ id: `behind:${m.id}`, title: `Catch up on ${m.name}`, detail: `${usd(m.owed)} behind since ${dayText(m.since)}. ${m.item?.type === 'subscription' && !isOwed(m.item, state.debts) ? 'Pay it if you use it. If not, cancel it and take it off Recurring.' : 'If you can’t pay it all, call them about a payment plan.'}` });
  }
  // The forecast counts bills you're behind on as due today: only the rest is a new problem.
  const warn = f?.forecast?.ready ? f.forecast.warning : null;
  const gap = warn ? warn.short - missed.reduce((s, m) => s + m.owed, 0) : 0;
  const fix = f?.safe?.short?.options?.[0]; // the same first choice as Plan's "Ways to close the gap"
  if (warn && gap > 0.5) moves.push({ id: 'short', title: `You’ll be ${usd(gap)} short around ${dayText(warn.date)}`, detail: `${warn.bill && !missed.length ? `${warn.bill.name} comes out then. ` : ''}${fix ? `To cover it: ${fix.title.charAt(0).toLowerCase()}${fix.title.slice(1)} (frees ${usd(fix.amount)}).` : 'Plan shows ways to cover it.'}` });
  for (const u of safely(() => underwaterDebts(debts), []).filter((u) => u.monthlyInterest > u.minPayment + 0.5).slice(0, 1)) {
    moves.push({ id: `underwater:${u.id}`, title: `${u.name} is growing`, detail: `Interest adds ${usd(u.monthlyInterest)} a month, and ${u.minPayment > 0 ? `you pay ${usd(u.minPayment)}` : 'no payment is set'}. Pay more than the interest, or ask for a lower rate.` });
  }
  const fund = f?.starter;
  if (fund && fund.first && fund.gap > 0.5) {
    moves.push({ id: 'starter', title: `Build your starter fund (${usd(fund.gap)} to go)`, detail: fund.monthsToFill ? `You’ll fill it in about ${plural(fund.monthsToFill, 'month')}.` : 'Even $20 a paycheck gets it going.' });
  }
  const ask = f?.lowerRate?.debts?.[0];
  if (ask?.best >= 50) {
    const idea = ask.ideas.find((i) => i.saves === ask.best) ?? ask.ideas[0];
    moves.push({ id: `rate:${ask.id}`, title: `Call about ${ask.name}: ${idea.title.charAt(0).toLowerCase()}${idea.title.slice(1)}`, detail: `It could save about ${usd(ask.best)}. The Debt page has what to say.` });
  }
  for (const p of (f?.planned?.items || []).filter((x) => x.status === 'late').slice(0, 1)) {
    moves.push({ id: `planned:${p.id}`, title: `${p.name} is overdue`, detail: `${usd(p.gap)} still needed for it.` });
  }
  const util = f?.utilization?.first;
  if (util && util.util > 0.5 && util.under30 > 0) {
    moves.push({ id: `util:${util.id}`, title: `${util.name} is ${Math.round(util.util * 100)}% used`, detail: `Paying ${usd(util.under30)} gets it under 30%, which helps your credit score.` });
  }
  const top = rated.find((d) => d.rate >= PAY_DEBT_ABOVE);
  if (top && !(fund && fund.first && fund.gap > 0.5)) {
    const room = spareUntilPayday(f);
    if (room?.fromMoney && room.spare >= 25) {
      const put = Math.floor(Math.min(room.spare * 0.5, num(top.balance)));
      const w = safely(() => windfallWhatIf(state, put, { debtId: top.id, today: todayIso }));
      if (put >= 20) moves.push({ id: `extra:${top.id}`, title: `Put ${usd(put)} extra on ${top.name}`, detail: `You have ${usd(room.spare)} spare before payday; half of it on your ${pct(top.rate)} debt${w?.interestSaved ? ` saves about ${usd(w.interestSaved)} in interest` : ''}.` });
    }
  }
  if (f?.checkIn?.due) moves.push({ id: 'checkin', title: 'Do your weekly check-in', detail: 'Five minutes to confirm bills and fix categories keeps every number right.' });
  return moves.slice(0, 4);
}

function decideNext(state, _ask, ctx) {
  const moves = nextMoves(state, {}, ctx);
  if (!moves.length) {
    return { kind: 'next', verdict: 'yes', text: 'Nothing needs you right now: bills are covered, nothing is behind and your plan is on track. Keep logging and do the weekly check-in.', lines: [] };
  }
  return { kind: 'next', verdict: 'info', text: moves.length === 1 ? 'One thing matters most right now:' : `The ${moves.length} things that matter most right now, in order:`, steps: moves, lines: [] };
}

// ── 7. Where can I cut? ─────────────────────────────────────────────────────────

/** The same list as the coach card (cuts.js). Null: nothing to go on, so the AI takes it. */
function decideCut(state, _ask, { todayIso }) {
  const { subs, total, asks } = whatToCut(state, { today: todayIso });
  const { gap } = cutWorth(state, total, { today: todayIso });
  const steps = [
    ...subs.slice(0, 5).map((s) => ({ id: `cut:${s.id}`, title: `${s.name}: ${usd(s.monthly)} a month`, detail: s.tracked ? 'Cancel it if you don’t use it.' : 'It repeats in your spending but isn’t in Recurring. Do you still use it?' })),
    ...asks.slice(0, 2).map((a) => ({ id: `ask:${a.id}`, title: `${a.name}: ask for a lower price`, detail: `You pay ${usd(a.monthly)} a month. Only they can tell you how much less it could be.` })),
  ];
  if (!steps.length) return null;
  const lead = subs.length
    ? `Your ${subs.length === 1 ? 'subscription costs' : `${subs.length} subscriptions add up to`} ${usd(total)} a month. Start with any you don’t use:`
    : 'You have no subscriptions in the app to cancel. This is worth a call:';
  const note = gap ? `${usd(gap)} more goes out than comes in each month, so anything you cut goes to that first.` : '';
  return { kind: 'cut', verdict: 'info', text: lead, steps, lines: [], ...(note ? { note } : {}) };
}

/** The item a message names: every word of its name that isn't filler, or its first one ("Klarna (50.25 x 24)"). */
function namedIn(said, items) {
  const text = ` ${said.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const parts = (name) => String(name || '').toLowerCase().replace(/\(.*$/, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !/^(the|my|home|card|loan|plan|monthly|payment|bill)$/.test(w));
  return items.map((it) => ({ it, hits: parts(it.name).filter((w) => text.includes(` ${w} `)).length }))
    .filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits)[0]?.it ?? null;
}

/**
 * "Should I cancel Klarna?" Asked this with the rule in its prompt, qwen3:4b still said yes to a
 * debt (trial, Dec 27 2026), so the app answers. Null for a bill it can't judge, like insurance.
 */
function decideCancel(state, { said }, ctx) {
  const items = (state.recurringItems || []).filter((r) => r.isActive !== false && r.type !== 'income');
  const debt = namedIn(said, ctx.debts);
  const item = namedIn(said, items);
  if (debt || (item && isOwed(item, state.debts))) {
    const name = debt?.name ?? item.name;
    const pay = num(debt?.minPayment) || num(item?.amount);
    return {
      kind: 'cancel', verdict: 'no', lines: [],
      text: `No. ${name} is money you owe${debt ? ` (${usd(debt.balance)} left)` : ''}, so it can’t be cancelled, and skipping a payment can mean late fees.${pay ? ` If ${usd(pay)} is too much right now, ask them for a later date or a smaller payment.` : ''}`,
    };
  }
  const sub = item && whatToCut(state, { today: ctx.todayIso }).subs.find((x) => x.id === item.id);
  if (!sub) return null;
  return { kind: 'cancel', verdict: 'info', lines: [], text: `If you don’t use it, yes. ${sub.name} costs ${usd(sub.monthly)} a month. Cancel it with them first, then tell me and I’ll take it off Recurring.` };
}

/** "Could I get cheaper internet?" The AI made up a price (same trial). Null when no such bill is in the app. */
function decideCheaper(state, { said }, ctx) {
  const bill = namedIn(said, whatToCut(state, { today: ctx.todayIso }).asks);
  if (!bill) return null;
  return { kind: 'cheaper', verdict: 'info', lines: [], text: `Maybe, but only the company can tell you the price. You pay ${usd(bill.monthly)} a month for ${bill.name}. Ask for their lowest price and check one other company. Then tell me the new price and I’ll update the bill.` };
}

// ── Entry point ─────────────────────────────────────────────────────────────────

/** Chips under the chat for the decisions the brain makes without being typed. */
export const BRAIN_QUESTIONS = [
  { id: 'next', text: 'What should I do next?' },
  { id: 'spare', text: 'Where should spare money go?' },
];

const DECIDE = { afford: decideAfford, spare: decideSpare, payOrSave: decidePayOrSave, extra: decideExtra, whichDebt: decideWhichDebt, next: decideNext, cut: decideCut, cancel: decideCancel, cheaper: decideCheaper };

/**
 * Answer a decision question on the phone (`earlier`: what they said before in this chat), or null when it isn't one (the chat AI takes it).
 */
export function thinkLocally(text, state, { today = new Date(), earlier = [] } = {}) {
  // A plan of their own in steps ("pay the card, then use it for school"), or a question about it.
  const plan = state && !/^\s*(please\s+)?(add|log|record|remove|delete|cancel|change|update|set|rename|mark)\b/i.test(text)
    ? safely(() => findCardPlan(text, state, { earlier })) : null;
  if (plan) {
    const todayIso = iso(today);
    const out = safely(() => decideCardPlan(plan, state, { todayIso, missed: safely(() => findMissedBills(state, { today: todayIso }), []) }));
    if (out) return { ...out, ask: { kind: 'cardPlan', amount: plan.pay } };
  }
  // While they're talking a plan through, a loosely worded question is about that plan, not a new
  // decision: only clear wording counts, and the chat AI (which gets the plan) takes the rest.
  const ask = parseAsk(text, { patternsOnly: Boolean(earlier.length && state && safely(() => lastPlan(earlier, state))) });
  if (!ask || !state) return null;
  const ctx = context(state, today);
  const out = safely(() => DECIDE[ask.kind](state, ask, ctx));
  return out ? { ...out, ask } : null;
}

/** The ranked moves, short, for the chat AI's facts. */
export function movesForAi(state, { today = new Date() } = {}) {
  return safely(() => nextMoves(state, { today }).map((m) => `${m.title}: ${m.detail}`), []);
}

/** The two-step card plan being discussed, worked out, for the chat AI's facts (null when there isn't one). */
export function planForAi(said, state, { today = new Date() } = {}) {
  return safely(() => cardPlanForAi(lastPlan(said, state), state, iso(today)));
}

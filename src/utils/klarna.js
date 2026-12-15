/**
 * Klarna payment plans, worked out from Klarna charges in your transactions (Klarna has no
 * API for your own purchases, but every instalment comes out of a bank account or card).
 *
 * Pay in 4: four equal payments two weeks apart, the first at checkout. Repeated charges of the
 * same amount about two weeks apart are one plan. Monthly financing (~30 days apart) has no
 * fixed count we can see, so it's shown without a "left to pay".
 */

const KLARNA = /klarna/i;
const DAY = 86400000;
const toDay = (iso) => Math.floor(Date.parse(iso) / DAY);
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);

export function isKlarna(t) {
  return t?.type === 'expense' && KLARNA.test(`${t.name} ${t.notes || ''}`);
}

/**
 * @returns plans: { key, amount, paid, total, remaining, leftToPay, nextDate, cadence, lastDate, guess }
 *   total/remaining/leftToPay are null for monthly plans (unknown length).
 */
export function detectKlarnaPlans(transactions, today = new Date().toISOString().slice(0, 10)) {
  const now = toDay(today);
  const charges = (transactions || [])
    .filter((t) => isKlarna(t) && t.date && now - toDay(t.date) <= 200 && now - toDay(t.date) >= 0)
    .map((t) => ({ amount: Math.round((Number(t.amount) || 0) * 100) / 100, day: toDay(t.date) }))
    .filter((c) => c.amount > 0);

  // Same amount → candidate plan; split into chains where gaps fit one cadence.
  const byAmount = new Map();
  for (const c of charges) {
    const list = byAmount.get(c.amount) || [];
    list.push(c.day);
    byAmount.set(c.amount, list);
  }

  const plans = [];
  for (const [amount, days] of byAmount) {
    days.sort((a, b) => a - b);
    let chain = [days[0]];
    const chains = [];
    for (let i = 1; i < days.length; i++) {
      const gap = days[i] - days[i - 1];
      if (gap === 0) continue; // same-day duplicate
      if (gap <= 35) chain.push(days[i]);
      else { chains.push(chain); chain = [days[i]]; }
    }
    chains.push(chain);

    for (const c of chains) {
      const gaps = c.slice(1).map((d, i) => d - c[i]);
      const avg = gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : null;
      const cadence = avg == null ? 'biweekly' : avg <= 20 ? 'biweekly' : 'monthly';
      const step = cadence === 'biweekly' ? 14 : 30;

      // A pay-in-4 chain can be longer than 4 if two plans share an amount: split into 4s.
      const groups = cadence === 'biweekly'
        ? Array.from({ length: Math.ceil(c.length / 4) }, (_, i) => c.slice(i * 4, i * 4 + 4))
        : [c];
      for (const g of groups) {
        const gLast = g[g.length - 1];
        const paid = g.length;
        const total = cadence === 'biweekly' ? 4 : null;
        const remaining = total == null ? null : Math.max(0, total - paid);
        // Finished, or gone quiet for too long to still be running.
        if (remaining === 0) continue;
        if (now - gLast > step + 10) continue;
        plans.push({
          key: `klarna:${amount}:${isoOf(g[0])}`,
          amount,
          paid,
          total,
          remaining,
          leftToPay: remaining == null ? null : Math.round(remaining * amount * 100) / 100,
          nextDate: isoOf(gLast + step),
          lastDate: isoOf(gLast),
          cadence,
          // One charge alone could be a one-off "pay now"; say so in the UI.
          guess: paid === 1,
        });
      }
    }
  }
  return plans.sort((a, b) => a.nextDate.localeCompare(b.nextDate));
}

/**
 * What a tracked pay-in-4 Klarna debt still owes given the latest transactions: 0 once all four
 * are paid. null means "can't tell" (monthly plans), so leave the balance as the person set it.
 */
export function klarnaBalance(debt, transactions, today) {
  if (debt.klarnaCadence !== 'biweekly') return null;
  const plan = detectKlarnaPlans(transactions, today).find((p) => p.key === debt.klarnaKey);
  return plan ? plan.leftToPay : 0;
}

const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export function debtFromKlarna(plan) {
  return {
    name: plan.total ? `Klarna (${plan.total} × $${money(plan.amount)})` : `Klarna ($${money(plan.amount)}/mo)`,
    balance: plan.leftToPay ?? plan.amount,
    apr: 0,
    minPayment: plan.cadence === 'biweekly' ? Math.round(plan.amount * 2 * 100) / 100 : plan.amount,
    dueDay: Number(plan.nextDate.slice(8, 10)) || 1,
    klarnaKey: plan.key,
    klarnaCadence: plan.cadence,
  };
}

/** The amount and first-charge date a tracked Klarna debt's key stands for. */
export function parseKlarnaKey(key) {
  const m = /^klarna:([\d.]+):(\d{4}-\d{2}-\d{2})$/.exec(String(key || ''));
  return m ? { amount: Number(m[1]), start: m[2] } : null;
}

/**
 * The transactions that paid a tracked Klarna plan: charges of the plan's amount from its first
 * charge on, about two weeks apart for pay-in-4 (four at most) or about a month apart for
 * monthly plans. `taken` holds ids another plan already claimed.
 */
export function klarnaChargesFor(debt, transactions, taken = new Set()) {
  const k = parseKlarnaKey(debt?.klarnaKey);
  if (!k) return [];
  const biweekly = debt.klarnaCadence === 'biweekly';
  const maxGap = biweekly ? 20 : 35;
  const charges = (transactions || [])
    .filter((t) => isKlarna(t) && t.date && t.date >= k.start && !taken.has(t.id)
      && Math.abs((Number(t.amount) || 0) - k.amount) < 0.005)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out = [];
  for (const t of charges) {
    const prev = out[out.length - 1];
    if (!prev) {
      if (toDay(t.date) - toDay(k.start) > 3) break; // the plan's first charge is missing
      out.push(t);
      continue;
    }
    const gap = toDay(t.date) - toDay(prev.date);
    if (gap === 0) continue; // same-day duplicate
    if (gap > maxGap) break;
    out.push(t);
    if (biweekly && out.length === 4) break;
  }
  return out;
}

/**
 * Links each tracked Klarna debt to the payments already in your transactions, so "paid" and
 * the progress bar count them, and fixes Klarna charges that were linked to the wrong Klarna
 * plan by name. Links never move a balance here: a pay-in-4 balance comes from the charges
 * themselves, and a monthly plan's balance is what you set when you added it.
 * Returns the same state when nothing changes.
 */
export function linkKlarnaPayments(state) {
  const debts = Array.isArray(state?.debts) ? state.debts : [];
  const plans = debts.filter((d) => d.klarnaKey);
  if (!plans.length) return state;
  const txns = Array.isArray(state.transactions) ? state.transactions : [];
  const byId = new Map(debts.map((d) => [d.id, d]));
  const owner = new Map(); // txn id → debt id
  const taken = new Set();
  // Oldest plans first, so a shared amount goes to the plan that started first.
  for (const d of [...plans].sort((a, b) => (a.klarnaKey.split(':')[2] || '').localeCompare(b.klarnaKey.split(':')[2] || ''))) {
    for (const t of klarnaChargesFor(d, txns, taken)) {
      taken.add(t.id);
      owner.set(t.id, d.id);
    }
  }

  let changed = false;
  let nextDebts = debts;
  const paid = new Map();
  const transactions = txns.map((t) => {
    const want = owner.get(t.id);
    const current = t.debtId ? byId.get(t.debtId) : null;
    let out = t;
    if (want) {
      // An explicit "not linked" choice ('') is kept; so is a link to a debt that isn't a Klarna plan.
      if (t.debtId === '' || (current && !current.klarnaKey)) return t;
      if (t.debtId !== want) {
        if (t.debtApplied > 0 && current) {
          nextDebts = nextDebts.map((d) => (d.id === current.id ? { ...d, balance: Math.round(((parseFloat(d.balance) || 0) + t.debtApplied) * 100) / 100 } : d));
        }
        out = { ...t, debtId: want, debtApplied: 0 };
        changed = true;
      }
    } else if (isKlarna(t) && current?.klarnaKey) {
      // Linked by name to a Klarna plan it isn't part of.
      if (t.debtApplied > 0) return t; // came off that balance on purpose; leave it
      const { debtId: _d, debtApplied: _a, ...rest } = t; // eslint-disable-line no-unused-vars
      out = rest;
      changed = true;
    }
    if (out.debtId) paid.set(out.debtId, (paid.get(out.debtId) || 0) + (Number(out.amount) || 0));
    return out;
  });

  // Progress starts from the whole plan: what's left plus what's been paid.
  nextDebts = nextDebts.map((d) => {
    if (!d.klarnaKey) return d;
    const k = parseKlarnaKey(d.klarnaKey);
    const full = d.klarnaCadence === 'biweekly' && k
      ? Math.round(Math.max(k.amount * 4, d.klarnaBase ? (Number(d.klarnaBase.balance) || 0) + (Number(d.klarnaBase.paid) || 0) * k.amount : 0) * 100) / 100
      : Math.round(((parseFloat(d.balance) || 0) + (paid.get(d.id) || 0)) * 100) / 100;
    if ((parseFloat(d.originalBalance) || 0) + 0.005 >= full) return d;
    changed = true;
    return { ...d, originalBalance: full };
  });
  return changed ? { ...state, debts: nextDebts, transactions } : state;
}

/** Pay-in-4 balances from the charges so far (0 once all four are paid). Same state when unchanged. */
export function refreshKlarnaBalances(state, today) {
  let changed = false;
  const debts = (state.debts || []).map((d) => {
    if (!d.klarnaKey || d.klarnaCadence !== 'biweekly') return d;
    const k = parseKlarnaKey(d.klarnaKey);
    if (!k) return d;
    const count = klarnaChargesFor(d, state.transactions).length;
    // A balance you set yourself wins; charges after it still come off it.
    const base = d.klarnaBase;
    const left = base
      ? Math.round(Math.max(0, (Number(base.balance) || 0) - Math.max(0, count - (Number(base.paid) || 0)) * k.amount) * 100) / 100
      : Math.round(Math.max(0, 4 - count) * k.amount * 100) / 100;
    if ((count === 0 && !base) || left === parseFloat(d.balance)) return d;
    changed = true;
    return { ...d, balance: left };
  });
  return changed ? { ...state, debts } : state;
}

/** A pay-in-4 Klarna debt whose balance and dates follow its charges. */
export function isTrackedKlarna(debt) {
  return Boolean(debt?.klarnaKey) && debt.klarnaCadence === 'biweekly' && Boolean(parseKlarnaKey(debt.klarnaKey));
}

const SCHEDULE_FIELDS = ['payFrequency', 'payAmount', 'nextDue', 'dueDay', 'minPayment'];
const same = (a, b) => {
  const blank = (v) => v == null || v === '' || v === 'monthly';
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  const na = Number(a);
  const nb = Number(b);
  return Number.isFinite(na) && Number.isFinite(nb) ? Math.abs(na - nb) < 0.005 : String(a) === String(b);
};

/**
 * Keeps what you changed on a tracked Klarna debt. Without this the next refresh puts the
 * balance and schedule back from the charges, so an edit looks like it did nothing.
 *  - a new balance becomes `klarnaBase` (balance + charges seen then); later charges come off it;
 *  - a new frequency, amount, date, due day or minimum sets `scheduleSet`, and the debt is paid
 *    on the schedule you picked (utils/debtSchedule.js) instead of every two weeks.
 */
export function keepKlarnaEdits(prev, next, transactions) {
  if (!isTrackedKlarna(prev) || !next) return next;
  const out = { ...next };
  if (!same(next.balance, prev.balance)) {
    out.klarnaBase = { balance: Math.round((parseFloat(next.balance) || 0) * 100) / 100, paid: klarnaChargesFor(prev, transactions).length };
  }
  if (!prev.scheduleSet && SCHEDULE_FIELDS.some((f) => !same(next[f], prev[f]))) out.scheduleSet = true;
  return out;
}

/**
 * What the Edit Debt form starts with for a tracked Klarna debt: "Every 2 weeks", the
 * instalment and the next charge date, matching how the app actually schedules it.
 */
export function klarnaFormValues(debt, transactions) {
  if (!isTrackedKlarna(debt) || debt.scheduleSet) return debt;
  const k = parseKlarnaKey(debt.klarnaKey);
  const paid = klarnaChargesFor(debt, transactions).length;
  return { ...debt, payFrequency: 'biweekly', payAmount: k.amount, nextDue: isoOf(toDay(k.start) + 14 * Math.min(paid, 3)) };
}

/** Undoes klarnaFormValues when the schedule wasn't touched, so saving keeps it automatic. */
export function klarnaFormResult(debt, shown, saved) {
  if (shown === debt || !shown) return saved;
  const untouched = ['payFrequency', 'payAmount', 'nextDue'].every((f) => same(saved[f], shown[f]));
  if (!untouched) return saved;
  const out = { ...saved };
  for (const f of SCHEDULE_FIELDS) out[f] = debt[f] ?? null;
  return out;
}

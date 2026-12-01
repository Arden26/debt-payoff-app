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

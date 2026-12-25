/**
 * Money you've put by for a bill or debt payment that's still a while off (the "Set aside $27 a
 * paycheck" tips). It's a note of what you've saved, not spending: nothing is logged, so paying the
 * bill later counts the money once. Safe to spend holds it back until then (utils/freedom.js).
 *
 * state.billAsides: { id, billId (the recurring payment's id, or the debt's), amount, due, date }.
 * An entry belongs to the payment due on `due`; once that's paid and the date rolls on, it's done.
 */
import { debtSchedule } from './debtSchedule.js';

// A due date you nudge by a few weeks keeps what you saved; the next quarter or year doesn't.
const SLACK_DAYS = 45;

const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** What's saved for each payment still coming: { [billId]: { saved, due, name, ids } }. */
export function billAsides(state, today = new Date()) {
  const out = {};
  for (const a of state?.billAsides || []) {
    const amount = Number(a.amount);
    if (!(amount > 0) || !a.billId || !a.due) continue;
    const rec = (state.recurringItems || []).find((r) => r.id === a.billId);
    let next = null;
    let name = '';
    if (rec) {
      if (rec.isActive) [next, name] = [rec.nextDate, rec.name];
    } else {
      const debt = (state.debts || []).find((d) => d.id === a.billId);
      const s = debt ? debtSchedule(debt, state, new Date(today)) : null;
      if (s) [next, name] = [s.dueDate, debt.name];
    }
    if (!next || a.due < addDays(next, -SLACK_DAYS)) continue;
    const cur = out[a.billId] || (out[a.billId] = { saved: 0, due: next, name, ids: [] });
    cur.saved = Math.round((cur.saved + amount) * 100) / 100;
    cur.ids.push(a.id);
  }
  return out;
}

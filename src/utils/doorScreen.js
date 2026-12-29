/**
 * The report for the screen by the door (docs/DOOR_SCREEN.md): bills and debt payments due in the
 * next 14 days. Pure: server/doorScreen.js reads the synced data, asks this and sends it.
 *
 * Only names, due dates, amounts and status leave here: no balances, account numbers, payment
 * links or past transactions. Add a field only if the doc and Arden both say so.
 */
import { billsBetween } from './freedom.js';
import { debtPaidStats } from './debtLink.js';
import { billDebtIds } from './billDebts.js';
import { addDays } from './formatters.js';

export const DAYS_AHEAD = 14;
export const MAX_BYTES = 8000; // the receiver takes 8 KB
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** A bill's name without anything that looks like an account or card number, link or email. */
export function safeName(name) {
  const clean = String(name || '')
    .replace(/\S+@\S+|https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/(ending( in)?|acct|account)\s*(no\.?|number)?\s*[#:]?\s*\d+/gi, ' ')
    .replace(/[#*•·.xX]{1,}[ -]?\d{2,}/g, ' ')
    .replace(/\d(?:[ -]?\d){3,}/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return clean || 'Bill';
}

/** Already paid, with a due date inside the window: paid bills drop off billsBetween. */
function paidRows(state, today, to) {
  const out = new Map();
  const items = new Map((state.recurringItems || []).filter((r) => r.isActive && r.type !== 'income').map((r) => [r.id, r]));
  for (const t of state.transactions || []) {
    const r = items.get(t.recurringId);
    if (!r || t.type !== 'expense' || !t.recurringDue || t.recurringDue < today || t.recurringDue > to) continue;
    const key = `${r.id}-${t.recurringDue}`;
    const kind = billDebtIds(r).length ? 'debt' : r.type === 'subscription' ? 'subscription' : 'bill';
    const row = out.get(key) || { name: r.name, due_date: t.recurringDue, amount: 0, kind, status: 'paid' };
    row.amount += Number(t.amount) || 0; // a bill paying several debts logs a part for each
    out.set(key, row);
  }
  // A debt with a monthly due day and no recurring bill, already paid for this month.
  const billed = new Set([...items.values()].flatMap(billDebtIds));
  const month = today.slice(0, 7);
  for (const d of state.debts || []) {
    const day = parseInt(d.dueDay, 10);
    if (!day || billed.has(d.id) || d.klarnaKey || (d.payFrequency && d.payFrequency !== 'monthly')) continue;
    const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
    const due = `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (due < today || due > to || !debtPaidStats(d, state.transactions, new Date(`${today}T12:00:00`)).minMet) continue;
    const amount = (state.transactions || [])
      .filter((t) => t.debtId === d.id && t.type === 'expense' && t.date?.startsWith(month))
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);
    out.set(`debt-${d.id}`, { name: d.name, due_date: due, amount, kind: 'debt', status: 'paid' });
  }
  return [...out.values()];
}

/** `today` is the person's own date (YYYY-MM-DD). */
export function doorScreenReport(state, { today, timezone, now = new Date() }) {
  const to = addDays(today, DAYS_AHEAD);
  const open = billsBetween(state, today, to).map((b) => ({
    name: b.name,
    due_date: b.late ? b.dueDate : b.date,
    amount: b.amount,
    kind: b.kind,
    status: b.late && b.dueDate < today ? 'overdue' : 'due',
  }));
  const items = [...open, ...paidRows(state, today, to)]
    // The app has no autopay setting yet, so it can't say either way.
    .map((i) => ({ ...i, name: safeName(i.name), amount: round2(i.amount), autopay: null }))
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.name.localeCompare(b.name));
  const sum = (rows) => round2(rows.reduce((s, i) => s + i.amount, 0));
  const totalDue = sum(items.filter((i) => i.status !== 'paid'));
  const totalPaid = sum(items.filter((i) => i.status === 'paid'));
  return fit({
    version: 1,
    source: 'financeos',
    generated_at: now.toISOString(),
    date: today,
    through: to,
    timezone,
    currency: 'USD',
    data_updated_at: state.updatedAt ? new Date(state.updatedAt).toISOString() : null,
    items,
    total_due: totalDue,
    total_paid: totalPaid,
    total: round2(totalDue + totalPaid),
  });
}

const bytes = (report) => new TextEncoder().encode(JSON.stringify(report)).length;

/**
 * Keeps the report within MAX_BYTES by leaving rows out: paid ones first, then the furthest off.
 * The totals still count every row, and `items_omitted` says how many aren't listed.
 */
function fit(report) {
  let omitted = 0;
  while (report.items.length && bytes({ ...report, items_omitted: omitted }) > MAX_BYTES) {
    let drop = report.items.findLastIndex((i) => i.status === 'paid');
    if (drop < 0) drop = report.items.length - 1;
    report.items.splice(drop, 1);
    omitted += 1;
  }
  return omitted ? { ...report, items_omitted: omitted } : report;
}

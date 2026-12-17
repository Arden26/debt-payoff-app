/**
 * Money between you and friends or family: what you owe someone, or what someone owes you.
 *
 * Kept apart from `debts` (cards, loans, Klarna), so money owed TO you never counts as debt in the
 * payoff plan. Each one keeps its own payment history:
 *
 *   { id, person, direction: 'i_owe' | 'owed_to_me', amount, balance, date, note,
 *     status: 'open' | 'paid', payments: [{ id, amount, date, note, at }], createdAt, updatedAt }
 *
 * `amount` is what was first lent or borrowed, `balance` what's still owed. Plain functions, no
 * network: the reducer (context/financeState.js) and the Claude connector both use them.
 */

export const DIRECTIONS = ['i_owe', 'owed_to_me'];

const toCents = (n) => Math.round((Number(n) || 0) * 100) / 100;
const paidOff = (balance) => balance <= 0.005;

/** A new friend debt from what was typed. `id` and `now` come from the caller. */
export function newFriendDebt({ person, direction, amount, date, note = '', mcpKey }, id, now = Date.now()) {
  const total = toCents(amount);
  return {
    id,
    person: String(person).trim(),
    direction,
    amount: total,
    balance: total,
    date,
    note: note || '',
    status: paidOff(total) ? 'paid' : 'open',
    payments: [],
    createdAt: now,
    updatedAt: now,
    ...(mcpKey ? { mcpKey } : {}),
  };
}

/**
 * Edit who, which way, when, the note, the amount or the status. Changing the amount keeps what
 * was already paid: the balance moves by the same difference (never below zero). Marking it paid
 * clears the balance; reopening a paid one puts back what's left after its payments.
 */
export function editFriendDebt(debt, changes, now = Date.now()) {
  const next = { ...debt };
  for (const key of ['person', 'direction', 'date', 'note']) {
    if (changes[key] !== undefined) next[key] = key === 'person' ? String(changes[key]).trim() : changes[key];
  }
  const paid = toCents((debt.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0));
  if (changes.amount !== undefined) {
    next.amount = toCents(changes.amount);
    next.balance = Math.max(0, toCents(next.amount - paid));
    next.status = paidOff(next.balance) ? 'paid' : 'open';
  }
  if (changes.status === 'paid') {
    next.balance = 0;
    next.status = 'paid';
  } else if (changes.status === 'open' && debt.status === 'paid') {
    next.balance = Math.max(0, toCents(next.amount - paid));
    next.status = 'open';
  }
  next.updatedAt = now;
  return next;
}

/**
 * Record a payment on a friend debt (either way). Returns { debt } or { error } when the payment
 * is more than what's still owed.
 */
export function addFriendPayment(debt, { amount, date, note = '', mcpKey }, id, now = Date.now()) {
  const paying = toCents(amount);
  if (paying > toCents(debt.balance) + 0.005) return { error: 'more_than_owed' };
  const balance = Math.max(0, toCents(debt.balance - paying));
  return {
    debt: {
      ...debt,
      balance,
      status: paidOff(balance) ? 'paid' : 'open',
      payments: [...(debt.payments || []), { id, amount: paying, date, note: note || '', at: now, ...(mcpKey ? { mcpKey } : {}) }],
      updatedAt: now,
    },
  };
}

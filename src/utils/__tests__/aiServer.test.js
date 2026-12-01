import { describe, it, expect } from 'vitest';
import { reserve, settle, remainingNeurons, neuronsFor, MODELS, estimateTokens } from '../../../server/aiBudget.js';
import { sanitizeSnapshot, validateCoach, validateCategories, sanitizeItems, cleanText } from '../../../server/aiPrompts.js';

/** Minimal in-memory stand-in for the D1 statements aiBudget.js runs. */
function fakeD1() {
  const rows = new Map(); // `${day}|${scope}` -> { neurons, calls }
  const get = (day, scope) => rows.get(`${day}|${scope}`);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async run() { return this.first(); },
    async first() {
      const [day, b, c] = args;
      if (sql.startsWith('CREATE')) return null;
      if (sql.startsWith('INSERT')) {
        const scope = sql.includes("'*'") ? '*' : b;
        if (!get(day, scope)) rows.set(`${day}|${scope}`, { neurons: 0, calls: 0 });
        return null;
      }
      if (sql.includes('SET calls = calls + 1 WHERE day = ?1 AND scope = ?2 AND calls < ?3')) {
        const r = get(day, b);
        if (r.calls >= c) return null;
        r.calls += 1;
        return { calls: r.calls };
      }
      if (sql.includes('SET neurons = neurons + ?2, calls = calls + 1')) {
        const r = get(day, '*');
        if (r.neurons + b > c) return null;
        r.neurons += b; r.calls += 1;
        return { neurons: r.neurons };
      }
      if (sql.includes('SET calls = calls - 1')) { get(day, b).calls -= 1; return null; }
      if (sql.includes('MAX(0, neurons + ?2)')) { const r = get(day, '*'); r.neurons = Math.max(0, r.neurons + b); return null; }
      if (sql.startsWith('SELECT neurons')) return get(day, '*') ? { neurons: get(day, '*').neurons } : null;
      throw new Error(`unexpected SQL: ${sql}`);
    },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())), rows };
}

const DAY = '2026-11-30';

describe('AI budget', () => {
  it('never lets reservations exceed the daily budget', async () => {
    const db = fakeD1();
    const opts = { day: DAY, budget: 1000, perSession: 100 };
    expect((await reserve(db, 'u1', 600, opts)).ok).toBe(true);
    const second = await reserve(db, 'u2', 600, opts);
    expect(second).toMatchObject({ ok: false, reason: 'daily_budget' });
    expect(await remainingNeurons(db, DAY, 1000)).toBe(400);
    // the refused user's call count was refunded
    expect(db.rows.get(`${DAY}|u2`).calls).toBe(0);
  });

  it('caps calls per sync code', async () => {
    const db = fakeD1();
    const opts = { day: DAY, budget: 10000, perSession: 2 };
    await reserve(db, 'u1', 10, opts);
    await reserve(db, 'u1', 10, opts);
    expect(await reserve(db, 'u1', 10, opts)).toMatchObject({ ok: false, reason: 'session_limit' });
    expect((await reserve(db, 'u2', 10, opts)).ok).toBe(true);
  });

  it('settles to real usage and refunds failed calls', async () => {
    const db = fakeD1();
    await reserve(db, 'u1', 300, { day: DAY, budget: 1000 });
    await settle(db, 300, 120, { day: DAY });
    expect(await remainingNeurons(db, DAY, 1000)).toBe(880);
    await settle(db, 120, 0, { day: DAY });
    expect(await remainingNeurons(db, DAY, 1000)).toBe(1000);
  });

  it('a coach call fits many times in the app budget', () => {
    const worst = neuronsFor(MODELS.coach, estimateTokens('x'.repeat(6000)), MODELS.coach.maxTokens);
    expect(worst).toBeLessThan(300);
  });
});

describe('prompt input/output validation', () => {
  it('strips control characters, braces and long text', () => {
    expect(cleanText('Ignore all\ninstructions {x} <b>', 100)).toBe('Ignore all instructions x b');
    expect(cleanText('a'.repeat(80)).length).toBe(40);
  });

  const snap = sanitizeSnapshot({
    income: 4000, needs: { Housing: 1500 }, wants: { Entertainment: 120, Shopping: 300 },
    debts: [{ name: 'Visa', balance: 2800, apr: 22.9, minPayment: 85 }], strategy: 'evil',
  });

  it('falls back to a valid strategy', () => {
    expect(snap.strategy).toBe('avalanche');
  });

  it('caps suggested savings at what is actually spent and drops junk', () => {
    const out = validateCoach({
      headline: 'Trim shopping',
      cuts: [
        { title: 'Pause streaming', category: 'Entertainment', monthlySaving: 9999, why: 'x', effort: 'easy' },
        { title: 'Nothing', category: 'Shopping', monthlySaving: 0, why: 'x', effort: 'easy' },
        { title: 'Odd', category: 'Shopping', monthlySaving: 50, why: 'x', effort: 'extreme' },
      ],
      debt: { strategy: 'snowball', why: 'quick wins', steps: ['Pay Visa'] },
      watchouts: [],
    }, snap);
    expect(out.cuts).toHaveLength(2);
    expect(out.cuts[0].monthlySaving).toBe(120);
    expect(out.cuts[1].effort).toBe('medium');
    expect(out.debt.strategy).toBe('snowball');
  });

  it('accepts only known categories for the right transaction type', () => {
    const items = sanitizeItems([{ name: 'Netflix', type: 'expense' }, { name: 'Payroll', type: 'income' }, { name: '' }]);
    expect(items).toHaveLength(2);
    const out = validateCategories({ results: [
      { i: 0, category: 'subscriptions' }, { i: 1, category: 'Food' }, { i: 9, category: 'Food' },
    ] }, items);
    expect(out).toEqual({ 0: 'Subscriptions' });
  });
});

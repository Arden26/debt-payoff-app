import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { buildFreedom } from '../../../utils/freedom.js';
import { addDays } from '../../../utils/formatters.js';

const TODAY = '2026-12-07';
const pay = Array.from({ length: 13 }, (_, i) => ({
  id: `p${i}`, type: 'income', category: 'Salary', name: 'Pay', amount: 135, incomeSource: 'cash', date: addDays('2026-12-01', -7 * i),
}));
const state = {
  transactions: pay,
  debts: [{ id: 'd1', name: 'Visa', balance: 2400, apr: 24.9, minPayment: 70, dueDay: 12 }],
  recurringItems: [{ id: 'r1', name: 'Car loan', amount: 500, frequency: 'monthly', nextDate: '2026-12-01', type: 'expense', isActive: true }],
  savingsGoals: [], budgetCategories: [], bankLinks: [],
  // "What you have now" set: this is what makes the forecast render.
  settings: { incomeMode: 'cash', extraDebtPayment: 0, debtStrategy: 'avalanche', onHand: { amount: 60, at: '2026-12-06' } },
};

vi.mock('../../../context/FinanceContext.jsx', () => ({ useFinance: () => ({ state, dispatch: () => {} }) }));
vi.mock('../useFreedom.js', async (orig) => ({
  ...(await orig()),
  useFreedom: () => buildFreedom(state, { today: TODAY }),
}));

const { ForecastCard, SafeToSpendCard, MoneyAhead } = await import('../MoneyAhead.jsx');

describe('Money ahead cards (the Plan page Safe to spend opens)', () => {
  it('render with what you have now set (was a blank screen: onHand is not defined)', () => {
    expect(buildFreedom(state, { today: TODAY }).forecast.ready).toBe(true);
    expect(() => renderToString(<ForecastCard />)).not.toThrow();
    expect(() => renderToString(<SafeToSpendCard />)).not.toThrow();
    expect(() => renderToString(<MoneyAhead />)).not.toThrow();
  });

  it('says an overdue bill is overdue instead of "call before today"', () => {
    const html = renderToString(<SafeToSpendCard />);
    expect(html).toContain('was due');
    expect(html).not.toMatch(/Call Car loan before/);
  });
});

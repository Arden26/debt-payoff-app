import { useMemo } from 'react';
import { todaySpend } from '../../utils/dailySpend.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { buildFreedom } from '../../utils/freedom.js';
import { todayISO } from '../../utils/formatters.js';

/** The seven debt-freedom tools, worked out once from the app's state (see utils/freedom.js). */
export function useFreedom() {
  const { state } = useFinance();
  const today = todayISO();
  return useMemo(
    () => buildFreedom(state, { today }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.transactions, state.debts, state.settings, state.recurringItems, state.savingsGoals, state.plannedExpenses, state.bankLinks, state.billAsides, state.pockets, today],
  );
}

/** Today's limit, what's spent of it and what's left (utils/dailySpend.js). */
export function useTodaySpend() {
  const { state } = useFinance();
  const today = todayISO();
  return useMemo(() => todaySpend(state, { today }), [state, today]);
}

/** $1,234 (cents when asked). */
export const usd = (n, cents = false) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
}).format(Math.round((Number(n) || 0) * (cents ? 100 : 1)) / (cents ? 100 : 1)).replace('-', '−');

export const dayName = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const monthsText = (n) => {
  if (n == null) return '';
  const y = Math.floor(n / 12);
  const m = n % 12;
  if (!y) return `${m} month${m === 1 ? '' : 's'}`;
  if (!m) return `${y} year${y === 1 ? '' : 's'}`;
  return `${y} yr ${m} mo`;
};

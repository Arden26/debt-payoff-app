import { useCallback } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { showUndo } from '../lib/undo.js';
import { haptic } from '../lib/native.js';

/** What each delete touches, so Undo can put those parts back and nothing else. */
const TOUCHES = {
  DELETE_TRANSACTION: ['transactions', 'debts', 'plannedExpenses', 'recurringItems', 'expectedIncome'],
  DELETE_EXPECTED: ['expectedIncome'],
  DELETE_SAVINGS_GOAL: ['savingsGoals'],
  DELETE_PLANNED: ['plannedExpenses'],
  SET_ASIDE_PLANNED: ['plannedExpenses', 'transactions'],
  PAY_PLANNED: ['plannedExpenses', 'transactions'],
  REOPEN_PLANNED: ['plannedExpenses'],
  DELETE_POCKET: ['pockets', 'settings'],
  DELETE_RECURRING: ['recurringItems'],
  DELETE_DEBT: ['debts', 'transactions', 'recurringItems'],
};

/**
 * remove({ type: 'DELETE_TRANSACTION', id }, 'Transaction deleted') deletes straight away and
 * offers Undo for a few seconds, instead of a browser pop-up asking first.
 */
export function useUndo() {
  const { state, dispatch } = useFinance();
  return useCallback((action, message) => {
    const keys = TOUCHES[action.type] || [];
    const slices = Object.fromEntries(keys.map((k) => [k, state[k]]));
    dispatch(action);
    haptic?.('light');
    showUndo(message, () => dispatch({ type: 'RESTORE_SLICES', slices }));
  }, [state, dispatch]);
}

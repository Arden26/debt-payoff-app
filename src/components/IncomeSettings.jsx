import { useMemo } from 'react';
import { formatCurrency, formatMonths, simulatePayoff } from '../utils/debtCalc.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { incomeAverage } from '../utils/incomePlan.js';
import { debtBudget } from '../utils/insights.js';

export function IncomeSettings({ income, onChange, debts, strategy }) {
  const set = (field) => (e) =>
    onChange((prev) => ({ ...prev, [field]: e.target.value }));

  const { state } = useFinance();
  // Income you log (Add → Income) is the one income the whole app uses.
  const logged = useMemo(() => incomeAverage(state.transactions, new Date(), state.settings), [state.transactions, state.settings]);
  const monthlyIncome = logged.entries > 0 ? logged.monthly : 0;

  const extraPayment = parseFloat(income.extraDebtPayment) || 0;
  // simulatePayoff takes what goes to debts each month: all minimums plus the extra payment.
  // Same figures as everywhere else (minimums capped at what's left), see debtBudget.
  const totalMins = debtBudget({}, debts);
  const totalBudget = totalMins + extraPayment;
  // Up to half your income; before any income is logged, a fixed range (never below what's set).
  const sliderMax = Math.max(Math.round(extraPayment / 25) * 25, monthlyIncome > 0 ? Math.round(monthlyIncome * 0.5 / 25) * 25 : 2000);

  // Live effect of just the extra-payment slider: compare the current
  // budget (with extra) against the same base budget with extra = 0,
  // so the number next to the slider reflects what dragging it actually buys.
  const sliderImpact = (() => {
    if (!debts || debts.length === 0 || extraPayment <= 0) return null;
    const withExtra = simulatePayoff(debts, totalBudget, strategy);
    const withoutExtra = simulatePayoff(debts, totalMins, strategy);
    if (!withExtra || !withoutExtra) return null;
    return {
      monthsSaved: Math.max(0, withoutExtra.payoffMonths - withExtra.payoffMonths),
      interestSaved: Math.max(0, withoutExtra.totalInterest - withExtra.totalInterest),
    };
  })();

  return (
    <div className="space-y-4">
      {logged.entries > 0 && (
        <div className="flex items-baseline justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-2">
          <span className="text-sm text-emerald-700">Your income, from what you’ve logged</span>
          <span className="font-semibold text-emerald-700 tabular-nums whitespace-nowrap">{formatCurrency(logged.monthly)}/mo</span>
        </div>
      )}

      {logged.entries === 0 && (
        <p className="text-xs text-slate-400">
          Log your income (Add → Income) and your plan works out what you can afford toward debt.
        </p>
      )}

      {totalMins > 0 && (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-slate-500">Minimums due each month</span>
          <span className="font-semibold tabular-nums">{formatCurrency(totalMins)}</span>
        </div>
      )}

      {/* Extra payment slider */}
      <div>
          <div className="flex justify-between items-center mb-1">
            <label className="label mb-0">Extra each month, on top of minimums</label>
            <span className="text-sm font-semibold text-blue-600">
              +{formatCurrency(extraPayment)}/mo
            </span>
          </div>
          <input
            type="range"
            aria-label="Extra each month, on top of minimums"
            aria-valuetext={`${formatCurrency(extraPayment)} a month`}
            min="0"
            max={sliderMax}
            step="25"
            value={income.extraDebtPayment}
            onChange={set('extraDebtPayment')}
          />
          <div className="flex justify-between text-xs text-slate-400 mt-0.5">
            <span>$0</span>
            <span>{formatCurrency(sliderMax)}</span>
          </div>
          {totalMins > 0 && (
            <p className="text-xs text-slate-400 mt-1">The payoff plan uses {formatCurrency(totalBudget)} a month: minimums + this extra.</p>
          )}
          {sliderImpact && (sliderImpact.monthsSaved > 0 || sliderImpact.interestSaved > 0) && (
            <p className="text-xs text-emerald-600 bg-emerald-50 rounded-lg px-2.5 py-1.5 mt-2">
              That extra {formatCurrency(extraPayment)}/mo pays debt off{' '}
              <strong>{formatMonths(sliderImpact.monthsSaved)} sooner</strong> and saves{' '}
              <strong>{formatCurrency(sliderImpact.interestSaved)}</strong> in interest.
            </p>
          )}
      </div>

      {/* How this income breaks down lives on the Plan page, so there's one copy of it. */}
      <p className="text-xs text-slate-400">
        See <a href="#/plan" className="underline underline-offset-2 hover:text-foreground">Your plan</a> for whether this debt is healthy for your income, where your money goes and what to cut to pay debt faster.
      </p>
    </div>
  );
}

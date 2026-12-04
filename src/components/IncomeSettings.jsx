import { useMemo } from 'react';
import { formatCurrency, formatMonths, biweeklyToMonthly, simulatePayoff } from '../utils/debtCalc.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { incomeAverage } from '../utils/incomePlan.js';
import { debtBudget } from '../utils/insights.js';

export function IncomeSettings({ income, onChange, debts, strategy }) {
  const set = (field) => (e) =>
    onChange((prev) => ({ ...prev, [field]: e.target.value }));

  const { state } = useFinance();
  // Income you log (Add → Income) is the one source the whole app uses. The typed amount
  // below only stands in until there is some.
  const logged = useMemo(() => incomeAverage(state.transactions, new Date(), state.settings), [state.transactions, state.settings]);
  const rawAmount = parseFloat(income.monthlyIncome) || 0;
  const typedMonthly =
    income.paySchedule === 'biweekly' ? biweeklyToMonthly(rawAmount) : rawAmount;
  const monthlyIncome = logged.entries > 0 ? logged.monthly : typedMonthly;

  const extraPayment = parseFloat(income.extraDebtPayment) || 0;
  // simulatePayoff takes what goes to debts each month: all minimums plus the extra payment.
  // Same figures as everywhere else (minimums capped at what's left), see debtBudget.
  const totalMins = debtBudget({}, debts);
  const totalBudget = totalMins + extraPayment;

  // Live effect of just the extra-payment slider: compare the current
  // budget (with extra) against the same base budget with extra = 0,
  // so the number next to the slider reflects what dragging it actually buys.
  const sliderImpact = (() => {
    if (!debts || debts.length === 0 || monthlyIncome <= 0 || extraPayment <= 0) return null;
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

      {/* Income input: only used until income is logged */}
      {logged.entries === 0 && (
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label">
            {income.paySchedule === 'biweekly' ? 'Paycheck Amount' : 'Monthly Income'} ($)
          </label>
          <input
            className="input"
            type="number"
            min="0"
            step="100"
            placeholder={income.paySchedule === 'biweekly' ? '1500' : '3000'}
            value={income.monthlyIncome}
            onChange={set('monthlyIncome')}
          />
        </div>

        <div>
          <label className="label">Pay Schedule</label>
          <select
            className="input"
            value={income.paySchedule}
            onChange={set('paySchedule')}
          >
            <option value="monthly">Monthly</option>
            <option value="biweekly">Biweekly (×26)</option>
          </select>
        </div>
      </div>

      )}
      {logged.entries === 0 && (
        <p className="text-xs text-slate-400 -mt-2">Log your income (Add → Income) and the app uses that instead.</p>
      )}

      {/* Monthly equivalent for biweekly */}
      {logged.entries === 0 && income.paySchedule === 'biweekly' && rawAmount > 0 && (
        <p className="text-xs text-slate-400 -mt-2">
          ≈ {formatCurrency(monthlyIncome)}/mo (26 checks ÷ 12)
        </p>
      )}

      {totalMins > 0 && (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-slate-500">Minimums due each month</span>
          <span className="font-semibold tabular-nums">{formatCurrency(totalMins)}</span>
        </div>
      )}

      {/* Extra payment slider */}
      {monthlyIncome > 0 && (
        <div>
          <div className="flex justify-between items-center mb-1">
            <label className="label mb-0">Extra each month, on top of minimums</label>
            <span className="text-sm font-semibold text-blue-600">
              +{formatCurrency(extraPayment)}/mo
            </span>
          </div>
          <input
            type="range"
            min="0"
            max={Math.round(monthlyIncome * 0.5)}
            step="25"
            value={income.extraDebtPayment}
            onChange={set('extraDebtPayment')}
          />
          <div className="flex justify-between text-xs text-slate-400 mt-0.5">
            <span>$0</span>
            <span>{formatCurrency(monthlyIncome * 0.5)}</span>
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
      )}

      {/* How this income breaks down lives on What you can afford, so there's one copy of it. */}
      {monthlyIncome > 0 && (
        <p className="text-xs text-slate-400">
          See <a href="#/afford" className="underline underline-offset-2 hover:text-foreground">What you can afford</a> for where this income goes and what to cut to pay debt faster.
        </p>
      )}
    </div>
  );
}

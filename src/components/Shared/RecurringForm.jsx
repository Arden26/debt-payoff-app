import { useState } from 'react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, RECURRING_TYPES } from '../../utils/categoryConfig.js';
import { FREQ_LABELS, todayISO } from '../../utils/formatters.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { defaultIncomeSource, incomeMode } from '../../utils/incomeSource.js';
import { IncomeSourcePicker } from './TransactionForm.jsx';
import { DEBT_CATEGORY, matchDebt } from '../../utils/debtLink.js';
import { perMonthFrom } from '../../utils/debtSchedule.js';

const defaults = () => ({
  name: '', amount: '', frequency: 'monthly',
  nextDate: todayISO(), category: 'Subscriptions', type: 'subscription', color: '#A88BB0',
});

export function RecurringForm({ initialValues, onSave, onCancel }) {
  const { state } = useFinance();
  const [values, setValues] = useState(() => ({
    ...defaults(),
    ...initialValues,
    // Income: cash or bank, passed on to each payment you mark received.
    incomeSource: initialValues?.incomeSource || defaultIncomeSource(state.settings, state.transactions),
  }));
  const [errors, setErrors] = useState({});

  const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));

  const cats = values.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  // The debt this bill pays (utils/recurringLink.js): picked, else the one its name points to
  // when it's a Debt Payment. Then its payments come off that debt and Today counts it once.
  const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0 || d.id === values.debtId);
  const guessedDebt = values.type !== 'income' && values.debtId === undefined && values.category === DEBT_CATEGORY
    ? matchDebt({ type: 'expense', category: DEBT_CATEGORY, name: values.name }, debts)
    : null;
  const debtChoice = values.type === 'income' ? '' : (values.debtId ?? guessedDebt?.id ?? '');
  const pickDebt = (id) => setValues((v) => ({
    ...v,
    debtId: id,
    // A bill that pays a debt is a debt payment; un-picking leaves the category to you.
    ...(id ? { category: DEBT_CATEGORY } : {}),
  }));
  const paidDebt = debts.find((d) => d.id === debtChoice);
  const monthlyBill = perMonthFrom(parseFloat(values.amount) || 0, values.frequency);
  const minDiffers = paidDebt && monthlyBill > 0 && Math.abs(monthlyBill - (parseFloat(paidDebt.minPayment) || 0)) >= 1;

  const validate = () => {
    const e = {};
    if (!values.name.trim()) e.name = 'Required';
    if (!values.amount || parseFloat(values.amount) <= 0) e.amount = 'Enter positive amount';
    if (!values.nextDate) e.nextDate = 'Required';
    return e;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) { setErrors(errs); return; }
    const rt = RECURRING_TYPES.find((r) => r.value === values.type);
    const out = { ...values, amount: parseFloat(values.amount), color: rt?.color ?? values.color };
    if (out.type !== 'income') delete out.incomeSource;
    if (out.type === 'income') delete out.debtId;
    else if (debtChoice || out.debtId !== undefined) out.debtId = debtChoice;
    onSave(out);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Type */}
      <div className="flex gap-2">
        {RECURRING_TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setValues((v) => ({ ...v, type: t.value, category: t.value === 'income' ? 'Salary' : 'Subscriptions' }))}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-xl border-2 transition-all ${
              values.type === t.value ? 'border-transparent text-white' : 'border-slate-200 text-slate-600 bg-card'
            }`}
            style={values.type === t.value ? { backgroundColor: t.color } : {}}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="label" htmlFor="rec-name">Name</label>
          <input id="rec-name" className={`input ${errors.name ? 'border-red-400' : ''}`} placeholder="Netflix, Rent, Salary…" value={values.name} onChange={set('name')} autoFocus />
          {errors.name && <p className="text-xs text-red-500 mt-0.5">{errors.name}</p>}
        </div>

        <div>
          <label className="label" htmlFor="rec-amount">Amount ($)</label>
          <input id="rec-amount" className={`input ${errors.amount ? 'border-red-400' : ''}`} type="number" inputMode="decimal" min="0" step="0.01" value={values.amount} onChange={set('amount')} />
          {errors.amount && <p className="text-xs text-red-500 mt-0.5">{errors.amount}</p>}
        </div>

        <div>
          <label className="label" htmlFor="rec-frequency">Frequency</label>
          <select id="rec-frequency" className="input" value={values.frequency} onChange={set('frequency')}>
            {Object.entries(FREQ_LABELS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </div>

        <div className="col-span-2">
          <label className="label" htmlFor="rec-next-due-pay-date">Next Due / Pay Date</label>
          <input id="rec-next-due-pay-date" className={`input ${errors.nextDate ? 'border-red-400' : ''}`} type="date" value={values.nextDate} onChange={set('nextDate')} />
        </div>

        {values.type === 'income' && (
          <IncomeSourcePicker
            value={values.incomeSource}
            mode={incomeMode(state.settings)}
            onChange={(src) => setValues((v) => ({ ...v, incomeSource: src }))}
          />
        )}

        {values.type !== 'income' && debts.length > 0 && (
          <div className="col-span-2">
            <label className="label" htmlFor="rec-pays-debt">Pays a debt?</label>
            <select id="rec-pays-debt" className="input" value={debtChoice} onChange={(e) => pickDebt(e.target.value)}>
              <option value="">No, a regular bill</option>
              {debts.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-0.5">
              {paidDebt
                ? `Each payment comes off ${paidDebt.name}, and Today counts this bill instead of the debt’s minimum.${minDiffers ? ` The debt’s minimum is $${(parseFloat(paidDebt.minPayment) || 0).toLocaleString('en-US')} a month; this is about $${monthlyBill.toLocaleString('en-US')}.` : ''}`
                : 'Pick the debt if this is a loan, card or plan payment, so it isn’t counted twice.'}
            </p>
          </div>
        )}

        <div className="col-span-2">
          <label className="label">Category</label>
          <div className="grid grid-cols-3 gap-1.5">
            {cats.map((c) => (
              <button
                key={c.name}
                type="button"
                aria-pressed={values.category === c.name}
                onClick={() => setValues((v) => ({ ...v, category: c.name }))}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                  values.category === c.name ? 'border-transparent text-white' : 'border-slate-200 text-slate-600 bg-card'
                }`}
                style={values.category === c.name ? { backgroundColor: c.color } : {}}
              >
                <span>{c.icon}</span> {c.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">{initialValues?.id ? 'Save Changes' : 'Add Recurring'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

import { useMemo, useRef, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { buildMerchantMemory, recallCategory } from '../../utils/insights.js';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, getCategoryConfig } from '../../utils/categoryConfig.js';
import { buildCategoryHistory, suggestCategory } from '../../utils/categorySuggest.js';
import { todayISO, FREQ_LABELS } from '../../utils/formatters.js';
import { DEBT_CATEGORY, matchDebt } from '../../utils/debtLink.js';
import { matchRecurring, autofillMatches } from '../../utils/recurringLink.js';
import { defaultIncomeSource, incomeMode, incomeSourceOf } from '../../utils/incomeSource.js';

const defaults = () => ({ type: 'expense', name: '', amount: '', date: todayISO(), category: 'Food', notes: '' });

export function TransactionForm({ initialValues, onSave, onCancel }) {
  const { state } = useFinance();
  const [values, setValues] = useState(() => {
    const v = { ...defaults(), ...initialValues };
    // Cash or bank: what the entry already says, else your main income type (see Settings).
    v.incomeSource = incomeSourceOf(v) ?? defaultIncomeSource(state.settings, state.transactions);
    return v;
  });
  const [errors, setErrors] = useState({});
  const memory = useMemo(() => buildMerchantMemory(state.transactions), [state.transactions]);
  // Once the user picks a category themselves, stop suggesting one.
  const categoryTouched = useRef(Boolean(initialValues?.category));

  const set = (field) => (e) => {
    const val = e.target.value;
    setValues((v) => {
      const next = { ...v, [field]: val };
      // Auto-switch category when type changes
      if (field === 'type') {
        next.category = val === 'income' ? 'Salary' : 'Food';
        categoryTouched.current = false;
      }
      if (field === 'category') categoryTouched.current = true;
      // Known merchant → the category you used last time (instant, no AI).
      if ((field === 'name' || field === 'type') && !categoryTouched.current) {
        const remembered = recallCategory(memory, next.name, next.type);
        if (remembered) next.category = remembered;
      }
      return next;
    });
  };

  // Suggested category from the name, notes and any bank details (offline, see categorySuggest.js).
  const history = useMemo(() => buildCategoryHistory(state.transactions), [state.transactions]);
  const suggestion = useMemo(() => {
    if (!values.name.trim()) return null;
    const s = suggestCategory(values, { history, debts: state.debts });
    return s && s.confidence >= 0.45 && s.category !== values.category ? s : null;
  }, [values, history, state.debts]);

  const cats = values.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const isDebt = values.type === 'expense' && values.category === DEBT_CATEGORY;
  const debts = state.debts || [];
  // Which debt this pays: the one picked, else the one its name points to.
  const guessed = useMemo(() => (isDebt && values.debtId === undefined ? matchDebt({ ...values, debtId: undefined }, debts) : null), [isDebt, values, debts]);
  const debtChoice = values.debtId ?? guessed?.id ?? '';
  // Which recurring bill (or recurring pay) this was: the one picked, else the one it matches.
  const recurringTouched = useRef(false);
  const bills = useMemo(
    () => (state.recurringItems || []).filter((r) => r.isActive !== false && (values.type === 'income' ? r.type === 'income' : r.type !== 'income')),
    [state.recurringItems, values.type]
  );
  const recurringGuess = useMemo(
    () => (values.recurringId === undefined ? matchRecurring({ ...values, amount: parseFloat(values.amount) || 0, debtId: isDebt ? debtChoice : undefined }, bills) : null),
    [values, bills, isDebt, debtChoice]
  );
  const recurringChoice = values.recurringId ?? recurringGuess?.id ?? '';

  // Autofill (new transactions): bills and debts the name points to; tap one to fill it all in.
  const [filled, setFilled] = useState(null);
  const fills = useMemo(
    () => (initialValues?.id || filled ? [] : autofillMatches(state, { type: values.type, name: values.name, amount: parseFloat(values.amount) || 0 })),
    [initialValues?.id, filled, state, values.type, values.name, values.amount]
  );
  const applyFill = (m) => {
    const f = m.fill;
    categoryTouched.current = true;
    recurringTouched.current = Boolean(f.recurringId);
    setValues((v) => ({
      ...v,
      name: f.name,
      amount: parseFloat(v.amount) > 0 || !(f.amount > 0) ? v.amount : String(f.amount),
      category: f.category,
      debtId: f.debtId,
      ...(f.recurringId ? { recurringId: f.recurringId } : {}),
    }));
    setFilled(m.name);
  };

  const validate = () => {
    const e = {};
    if (!values.name.trim()) e.name = 'Required';
    if (!values.amount || parseFloat(values.amount) <= 0) e.amount = 'Enter positive amount';
    if (!values.date) e.date = 'Required';
    return e;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) { setErrors(errs); return; }
    const out = { ...values, amount: parseFloat(values.amount) };
    if (isDebt) out.debtId = debtChoice; // '' = not linked to a debt
    else delete out.debtId;
    // Only a choice made here is saved; otherwise the app matches it (utils/recurringLink.js).
    if (recurringTouched.current) out.recurringId = recurringChoice;
    if (out.type !== 'income') {
      delete out.incomeSource;
      delete out.sameAsIncomeId;
      delete out.notSameIncome;
    }
    onSave(out);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Type toggle */}
      <div className="flex rounded-xl overflow-hidden border border-slate-200 p-1 gap-1 bg-slate-50">
        {['expense', 'income'].map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => set('type')({ target: { value: t } })}
            className={`flex-1 py-2 text-sm font-medium rounded-lg capitalize transition-all ${
              values.type === t
                ? t === 'income' ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {t === 'income' ? '↑ Income' : '↓ Expense'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <label className="label" htmlFor="txn-description">Description</label>
          <input id="txn-description" className={`input ${errors.name ? 'border-red-400' : ''}`} placeholder="Coffee, Rent, Paycheck…" value={values.name} onChange={set('name')} autoFocus={!initialValues?.id} />
          {errors.name && <p className="text-xs text-red-500 mt-0.5">{errors.name}</p>}
          {fills.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-1.5" role="group" aria-label="Fill in from">
              {fills.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => applyFill(m)}
                  className="text-left px-2.5 py-1 rounded-xl border border-slate-200 bg-card hover:border-primary text-xs"
                  aria-label={`Fill in ${m.name}, ${m.detail}`}
                >
                  <span className="font-semibold text-foreground">{m.name}</span>
                  <span className="text-muted-foreground"> · {m.detail}</span>
                </button>
              ))}
            </div>
          )}
          {filled && <p className="text-xs text-muted-foreground mt-1">Filled in from {filled}. Change anything below.</p>}
        </div>

        <div>
          <label className="label" htmlFor="txn-amount">Amount ($)</label>
          <input id="txn-amount" className={`input ${errors.amount ? 'border-red-400' : ''}`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={values.amount} onChange={set('amount')} />
          {errors.amount && <p className="text-xs text-red-500 mt-0.5">{errors.amount}</p>}
        </div>

        <div>
          <label className="label" htmlFor="txn-date">Date</label>
          <input id="txn-date" className={`input ${errors.date ? 'border-red-400' : ''}`} type="date" value={values.date} onChange={set('date')} />
        </div>

        {values.type === 'income' && (
          <IncomeSourcePicker
            value={values.incomeSource}
            locked={values.source === 'bank'}
            mode={incomeMode(state.settings)}
            sameAs={values.sameAsIncomeId}
            onChange={(src) => setValues((v) => ({ ...v, incomeSource: src }))}
            onCountAgain={() => setValues((v) => ({ ...v, sameAsIncomeId: undefined, notSameIncome: true }))}
          />
        )}

        <div className="col-span-2">
          <label className="label">Category</label>
          {suggestion && (
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs">
              <span className="flex-1 min-w-0 text-muted-foreground">
                Looks like <span className="font-semibold text-foreground">{getCategoryConfig(suggestion.category, values.type).icon} {suggestion.category}</span>
                <span className="block truncate">{suggestion.reasons[0]}</span>
              </span>
              <button
                type="button"
                onClick={() => { categoryTouched.current = true; setValues((v) => ({ ...v, category: suggestion.category })); }}
                className="btn-secondary !py-1 !px-3 text-xs shrink-0"
              >
                Use it
              </button>
            </div>
          )}
          <div className="grid grid-cols-3 gap-1.5">
            {cats.map((c) => (
              <button
                key={c.name}
                type="button"
                aria-pressed={values.category === c.name}
                onClick={() => { categoryTouched.current = true; setValues((v) => ({ ...v, category: c.name })); }}
                className={`flex items-center gap-1.5 px-2 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                  values.category === c.name
                    ? 'border-transparent text-white'
                    : 'border-slate-200 text-slate-600 hover:border-slate-300 bg-card'
                }`}
                style={values.category === c.name ? { backgroundColor: c.color } : {}}
              >
                <span>{c.icon}</span> {c.name}
              </button>
            ))}
          </div>
        </div>

        {isDebt && debts.length > 0 && (
          <div className="col-span-2">
            <label className="label" htmlFor="txn-which-debt">Which debt?</label>
            <select id="txn-which-debt" className="input" value={debtChoice} onChange={(e) => setValues((v) => ({ ...v, debtId: e.target.value }))}>
              <option value="">Not linked to a debt</option>
              {debts.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-0.5">
              {debtChoice
                ? (debts.find((d) => d.id === debtChoice)?.bankAccountId
                  ? 'Counts as paid on this debt. Its balance comes from your bank.'
                  : 'Counts as paid on this debt and comes off its balance.')
                : 'Pick the debt so it counts towards its payoff.'}
            </p>
          </div>
        )}

        {bills.length > 0 && (
          <div className="col-span-2">
            <label className="label" htmlFor="txn-recurring">{values.type === 'income' ? 'Regular pay?' : 'Recurring payment?'}</label>
            <select
              id="txn-recurring"
              className="input"
              value={recurringChoice}
              onChange={(e) => { recurringTouched.current = true; setValues((v) => ({ ...v, recurringId: e.target.value })); }}
            >
              <option value="">{values.type === 'income' ? 'No, a one-off' : 'No, a one-off payment'}</option>
              {bills.map((r) => (
                <option key={r.id} value={r.id}>{r.name} · {FREQ_LABELS[r.frequency] ?? 'Monthly'}</option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-0.5">
              {recurringChoice
                ? (values.type === 'income' ? 'Counts as this pay received on Recurring.' : 'Counts as this bill paid on Recurring, so it isn’t counted again.')
                : 'Pick one if this paid something on Recurring.'}
            </p>
          </div>
        )}

        <div className="col-span-2">
          <label className="label" htmlFor="txn-notes-optional">Notes (optional)</label>
          <input id="txn-notes-optional" className="input" placeholder="Add a note…" value={values.notes} onChange={set('notes')} />
        </div>
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className={`btn flex-1 text-white ${values.type === 'income' ? 'bg-emerald-500 hover:bg-emerald-600 focus:ring-emerald-400' : 'bg-rose-500 hover:bg-rose-600 focus:ring-rose-400'}`}>
          {initialValues?.id ? 'Save Changes' : `Add ${values.type === 'income' ? 'Income' : 'Expense'}`}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

/** Income: did it come in as cash or to the bank? Bank-synced deposits are always bank. */
export function IncomeSourcePicker({ value, locked, mode, sameAs, onChange, onCountAgain }) {
  const ignored = (mode === 'cash' && value === 'bank') || (mode === 'bank' && value === 'cash');
  return (
    <div className="col-span-2">
      <span className="label" id="income-source-label">How did you get it?</span>
      <div role="radiogroup" aria-labelledby="income-source-label" className="grid grid-cols-2 gap-1.5">
        {[['cash', '💵 Cash'], ['bank', '🏦 Bank deposit']].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            disabled={locked && id !== value}
            onClick={() => onChange(id)}
            className={`px-2 py-1.5 rounded-xl text-xs font-medium border transition-all disabled:opacity-40 ${
              value === id ? 'border-transparent bg-emerald-500 text-white' : 'border-slate-200 text-slate-600 hover:border-slate-300 bg-card'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {locked && <p className="text-xs text-slate-400 mt-0.5">This came from your bank.</p>}
      {ignored && (
        <p className="text-xs text-attention mt-0.5">
          Your main income is {mode === 'cash' ? 'cash' : 'bank deposits'}, so this won’t count as income. You can change that in Settings.
        </p>
      )}
      {sameAs && mode === 'mixed' && value === 'bank' && (
        <p className="text-xs text-muted-foreground mt-0.5">
          Not counted: you said it’s the same money as a cash entry.{' '}
          <button type="button" onClick={onCountAgain} className="underline font-medium text-foreground">Count it</button>
        </p>
      )}
    </div>
  );
}

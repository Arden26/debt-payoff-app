import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, RECURRING_TYPES } from '../../utils/categoryConfig.js';
import { fmt, FREQ_LABELS, todayISO } from '../../utils/formatters.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { defaultIncomeSource, incomeMode } from '../../utils/incomeSource.js';
import { IncomeSourcePicker } from './TransactionForm.jsx';
import { DEBT_CATEGORY, matchDebt } from '../../utils/debtLink.js';
import { perPaymentFrom } from '../../utils/debtSchedule.js';
import { PayLinkField } from './PayLink.jsx';
import { cleanPayLink } from '../../utils/payLink.js';
import { billDebtIds, debtLinkFields, monthlyMin } from '../../utils/billDebts.js';
import { cashOf, haveSource, PAY_WITH, payWithOf } from '../../utils/pockets.js';
import { PAY_MODES, usualPay } from '../../utils/comingIn.js';

const defaults = () => ({
  payLink: '',
  name: '', amount: '', frequency: 'monthly',
  nextDate: todayISO(), category: 'Subscriptions', type: 'subscription', color: '#A88BB0',
});

export function RecurringForm({ initialValues, onSave, onCancel }) {
  const { state } = useFinance();
  const [values, setValues] = useState(() => ({
    ...defaults(),
    ...initialValues,
    // Pay that varies, saved without a usual amount: the field stays empty.
    ...(initialValues?.amountVaries && !(parseFloat(initialValues.amount) > 0) ? { amount: '' } : {}),
    // Income: cash or bank, passed on to each payment you mark received.
    incomeSource: initialValues?.incomeSource || defaultIncomeSource(state.settings, state.transactions),
  }));
  const [errors, setErrors] = useState({});
  const [moreOpen, setMoreOpen] = useState(() => billDebtIds(initialValues || {}).length > 0 || Boolean(initialValues?.payLink));

  const set = (field) => (e) => setValues((v) => ({ ...v, [field]: e.target.value }));
  // What pay that varies usually comes to, from the income you've logged.
  const usualAmount = values.type === 'income' && values.amountVaries ? usualPay(state, { ...values, amount: 0 }) : null;
  const usual = usualAmount ? `$${usualAmount.toLocaleString('en-US')}` : '';

  // Cash or card: a bill paid in cash comes out of the cash you hold (utils/pockets.js).
  const payWith = payWithOf(state, values);
  const cash = haveSource(state) === 'typed' ? null : cashOf(state);

  const cats = values.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  // The debts this bill pays (utils/billDebts.js): picked, else the one its name points to when
  // it's a Debt Payment. One bill can pay several (one Klarna payment for three plans). Each
  // payment comes off those debts and Today counts the bill once.
  const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0 || billDebtIds(values).includes(d.id));
  const guessedDebt = values.type !== 'income' && values.debtId === undefined && values.category === DEBT_CATEGORY
    ? matchDebt({ type: 'expense', category: DEBT_CATEGORY, name: values.name }, debts)
    : null;
  const picked = values.type === 'income' ? [] : (values.debtId === undefined && guessedDebt ? [guessedDebt.id] : billDebtIds(values));
  const paidDebts = debts.filter((d) => picked.includes(d.id));
  // What those debts' payments add up to, a month and for each payment of this bill.
  const debtsMonthly = Math.round(paidDebts.reduce((s, d) => s + monthlyMin(d), 0) * 100) / 100;
  const debtsEach = perPaymentFrom(debtsMonthly, values.frequency);
  const amountDiffers = paidDebts.length > 0 && debtsEach > 0 && Math.abs((parseFloat(values.amount) || 0) - debtsEach) >= 0.01;
  const toggleDebt = (id) => setValues((v) => {
    const now = v.debtId === undefined && guessedDebt ? [guessedDebt.id] : billDebtIds(v);
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    const sum = debts.filter((d) => next.includes(d.id)).reduce((s, d) => s + monthlyMin(d), 0);
    return {
      ...v,
      ...debtLinkFields(next),
      // A bill that pays debts is a debt payment, and its amount is what those debts' payments
      // add up to (change it after if you pay more). Un-picking leaves the rest to you.
      ...(next.length ? { category: DEBT_CATEGORY, ...(sum > 0 ? { amount: String(perPaymentFrom(sum, v.frequency)) } : {}) } : {}),
    };
  });

  const validate = () => {
    const e = {};
    if (!values.name.trim()) e.name = 'Required';
    const varies = values.type === 'income' && values.amountVaries;
    if (!varies && (!values.amount || parseFloat(values.amount) <= 0)) e.amount = 'Enter positive amount';
    if (varies && values.amount !== '' && values.amount != null && !(parseFloat(values.amount) >= 0)) e.amount = 'Enter an amount or leave it empty';
    if (!values.nextDate) e.nextDate = 'Required';
    if (values.type !== 'income' && values.payLink?.trim() && !cleanPayLink(values.payLink)) e.payLink = 'That doesn’t look like a website';
    return e;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length) { setErrors(errs); if (errs.payLink) setMoreOpen(true); return; }
    const rt = RECURRING_TYPES.find((r) => r.value === values.type);
    const out = { ...values, amount: parseFloat(values.amount) || 0, color: rt?.color ?? values.color };
    if (out.type !== 'income') { delete out.incomeSource; delete out.payMode; delete out.amountVaries; delete out.logFrom; delete out.loggedThrough; }
    else {
      // Payday options (utils/comingIn.js). "Log it for me" starts from today: paydays already
      // past aren't logged now, so nothing you logged yourself is counted twice.
      out.amountVaries = Boolean(values.amountVaries);
      out.payMode = out.amountVaries && values.payMode === 'log' ? 'ask' : (values.payMode || 'ask');
      if (out.payMode === 'log' && initialValues?.payMode !== 'log') { out.logFrom = todayISO(); delete out.loggedThrough; }
    }
    if (out.type === 'income') { delete out.debtId; delete out.debtIds; delete out.payWith; }
    else if (picked.length || out.debtId !== undefined) Object.assign(out, debtLinkFields(picked));
    // Its amount is the debts' payments: it keeps following them (a debt's minimum changes, or one
    // is paid off). A different amount you typed stays yours.
    if (out.type !== 'income') out.payWith = payWith;
    if (out.type !== 'income') out.syncAmount = picked.length > 0 && debtsEach > 0 && Math.abs(out.amount - debtsEach) < 0.01;
    if (out.debtIds === undefined) delete out.debtIds;
    out.payLink = out.type === 'income' ? '' : cleanPayLink(out.payLink);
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
          <input id="rec-name" className={`input ${errors.name ? 'border-red-400' : ''}`} placeholder="Netflix, Rent, Salary…" value={values.name} onChange={set('name')} autoFocus={!initialValues?.id} />
          {errors.name && <p className="text-xs text-red-500 mt-0.5">{errors.name}</p>}
        </div>

        <div>
          <label className="label" htmlFor="rec-amount">{values.type === 'income' && values.amountVaries ? 'Usual amount ($, optional)' : 'Amount ($)'}</label>
          <input id="rec-amount" className={`input ${errors.amount ? 'border-red-400' : ''}`} type="number" inputMode="decimal" min="0" step="0.01" value={values.amount} onChange={set('amount')} placeholder={values.type === 'income' && values.amountVaries ? (usual ? `About ${usual}` : 'Varies') : undefined} />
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
          <div className="col-span-2 space-y-3">
            <label className="flex items-start gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 w-4 h-4"
                checked={Boolean(values.amountVaries)}
                onChange={(e) => setValues((v) => ({ ...v, amountVaries: e.target.checked, payMode: e.target.checked && v.payMode === 'log' ? 'ask' : v.payMode }))}
              />
              <span>
                <span className="font-medium text-foreground">The amount changes each time</span>
                <span className="block text-xs text-muted-foreground">Leave the amount empty and the app uses what you usually get{usual ? `, about ${usual}` : ''}, worked out from the pay you log.</span>
              </span>
            </label>
            <div>
              <span className="label" id="rec-pay-mode">On payday</span>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-labelledby="rec-pay-mode">
                {PAY_MODES.map((m) => {
                  const off = m.id === 'log' && values.amountVaries;
                  const on = (values.payMode || 'ask') === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={off}
                      onClick={() => setValues((v) => ({ ...v, payMode: m.id }))}
                      className={`px-2 py-2 rounded-xl text-xs font-medium border transition-all min-h-[40px] ${on ? 'border-transparent bg-primary text-primary-foreground' : 'border-slate-200 text-slate-600 bg-card'} ${off ? 'opacity-40' : ''}`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {PAY_MODES.find((m) => m.id === (values.payMode || 'ask'))?.hint}
                {values.amountVaries ? ' Log it for me needs a set amount.' : ''}
              </p>
            </div>
          </div>
        )}

        {values.type === 'income' && (
          <IncomeSourcePicker
            value={values.incomeSource}
            mode={incomeMode(state.settings)}
            onChange={(src) => setValues((v) => ({ ...v, incomeSource: src }))}
          />
        )}

        {values.type !== 'income' && (
          <div className="col-span-2">
            <span className="label" id="rec-pay-with">Paid with</span>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-labelledby="rec-pay-with">
              {PAY_WITH.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={payWith === m.id}
                  onClick={() => setValues((v) => ({ ...v, payWith: m.id }))}
                  className={`flex items-center justify-center gap-2 px-3 min-h-[48px] rounded-xl text-sm font-semibold border transition-all ${payWith === m.id ? 'border-transparent bg-primary text-primary-foreground' : 'border-slate-200 text-slate-600 bg-card'}`}
                >
                  <span aria-hidden="true">{m.icon}</span> {m.label}
                </button>
              ))}
            </div>
            {payWith === 'cash' && (
              <p className="text-xs text-slate-400 mt-1">
                Marking it paid takes it out of your cash{cash ? ` (${fmt.currency(cash.amount)} now)` : ''}.
              </p>
            )}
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

        {values.type !== 'income' && (
          <details className="ux-why col-span-2" open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
            <summary>{debts.length > 0 ? 'Pays a debt, payment website' : 'Payment website'}<ChevronDown size={14} aria-hidden="true" /></summary>
            <div className="grid grid-cols-2 gap-3 pt-2">
              {values.type !== 'income' && debts.length > 0 && (
                <div className="col-span-2">
                  <span className="label" id="rec-pays-debts">Pays which debts?</span>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="rec-pays-debts">
                    {debts.map((d) => {
                      const on = picked.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleDebt(d.id)}
                          className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-all ${on ? 'border-transparent bg-primary text-primary-foreground' : 'border-slate-200 text-slate-600 bg-card'}`}
                        >
                          {on ? '✓ ' : ''}{d.name}{monthlyMin(d) > 0 ? ` · $${monthlyMin(d).toLocaleString('en-US')}/mo` : ''}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    {paidDebts.length
                      ? `${paidDebts.length > 1 ? `These ${paidDebts.length} debts’ payments add up to` : `${paidDebts[0].name}’s payment is`} $${debtsMonthly.toLocaleString('en-US')} a month. Each payment of this bill comes off ${paidDebts.length > 1 ? 'them, split by their payments' : 'it'}, and Today counts it once.${amountDiffers ? '' : ' The amount follows their payments.'}`
                      : 'So it isn’t counted twice.'}
                  </p>
                  {amountDiffers && (
                    <button type="button" className="text-xs text-primary font-medium mt-1" onClick={() => setValues((v) => ({ ...v, amount: String(debtsEach) }))}>
                      Use ${debtsEach.toLocaleString('en-US')} as the amount
                    </button>
                  )}
                </div>
              )}

              {values.type !== 'income' && (
                <PayLinkField id="rec-pay-link" value={values.payLink ?? ''} onChange={set('payLink')} error={errors.payLink} />
              )}
            </div>
          </details>
        )}
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">{initialValues?.id ? 'Save Changes' : 'Add Recurring'}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
      </div>
    </form>
  );
}

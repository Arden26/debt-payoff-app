import { useState } from 'react';
import { useFinance } from '../context/FinanceContext.jsx';
import { FREQ_LABELS } from '../utils/formatters.js';
import { billPays, billDebtIds } from '../utils/billDebts.js';
import { PayLinkField } from './Shared/PayLink.jsx';
import { cleanPayLink } from '../utils/payLink.js';
import { perMonthFrom, FREQ_TEXT } from '../utils/debtSchedule.js';

const DEFAULT_VALUES = {
  name: '',
  balance: '',
  apr: '',
  minPayment: '',
  dueDay: '',
  promoApr: '',
  promoEnd: '',
  kind: '',
  creditLimit: '',
  payFrequency: 'monthly',
  payAmount: '',
  nextDue: '',
  payLink: '',
};

// Suggested debt types for quick fill
const DEBT_PRESETS = [
  { label: 'Credit Card', apr: 24.99, kind: 'card' },
  { label: 'Auto Loan', apr: 7.5, kind: 'loan' },
  { label: 'Student Loan', apr: 5.5, kind: 'loan' },
  { label: 'Personal Loan', apr: 12.0, kind: 'loan' },
  { label: 'Medical Debt', apr: 0, kind: 'loan' },
];

export function DebtForm({ initialValues, onSave, onCancel, isEditing = false, note = null }) {
  const [values, setValues] = useState({ ...DEFAULT_VALUES, ...(initialValues ?? {}), kind: initialValues?.kind ?? '', creditLimit: initialValues?.creditLimit ?? '', promoApr: initialValues?.promoApr ?? '', promoEnd: initialValues?.promoEnd ?? '', payFrequency: initialValues?.payFrequency || 'monthly', payAmount: initialValues?.payAmount ?? '', nextDue: initialValues?.nextDue ?? '' });
  const monthly = !values.payFrequency || values.payFrequency === 'monthly';
  const [promo, setPromo] = useState(Boolean(initialValues?.promoEnd));
  const [errors, setErrors] = useState({});
  // The recurring payment that pays this debt (stored on that item, utils/recurringLink.js).
  const { state } = useFinance();
  const bills = (state.recurringItems || []).filter((r) => r.isActive !== false && r.type !== 'income');
  const linkedBill = initialValues?.id ? bills.find((r) => billPays(r, initialValues.id)) : null;
  const [paidBy, setPaidBy] = useState(linkedBill?.id ?? '');
  const paidByBill = bills.find((r) => r.id === paidBy);

  const set = (field) => (e) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  const validate = () => {
    const errs = {};
    if (!values.name.trim()) errs.name = 'Required';
    const bal = parseFloat(values.balance);
    if (isNaN(bal) || bal <= 0) errs.balance = 'Enter a positive balance';
    const apr = parseFloat(values.apr);
    if (isNaN(apr) || apr < 0 || apr > 100) errs.apr = '0–100%';
    if (monthly) {
      const min = parseFloat(values.minPayment);
      if (isNaN(min) || min <= 0) errs.minPayment = 'Enter minimum payment';
    } else {
      const each = parseFloat(values.payAmount);
      if (isNaN(each) || each <= 0) errs.payAmount = 'Enter the payment';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.nextDue || '')) errs.nextDue = 'Pick the next payment date';
    }
    if (values.dueDay !== '' && values.dueDay != null) {
      const day = parseInt(values.dueDay, 10);
      if (isNaN(day) || day < 1 || day > 31) errs.dueDay = '1–31';
    }
    if (values.creditLimit !== '' && values.creditLimit != null) {
      const lim = parseFloat(values.creditLimit);
      if (isNaN(lim) || lim <= 0) errs.creditLimit = 'Enter the card’s limit';
    }
    if (promo) {
      const p = values.promoApr === '' ? 0 : parseFloat(values.promoApr);
      if (isNaN(p) || p < 0 || p > 100) errs.promoApr = '0–100%';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.promoEnd || '')) errs.promoEnd = 'Pick the date it ends';
    }
    if (values.payLink?.trim() && !cleanPayLink(values.payLink)) errs.payLink = 'That doesn’t look like a website';
    return errs;
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    onSave({
      ...values,
      // '' clears it (kept as a field, so removing a link syncs to your other devices).
      payLink: cleanPayLink(values.payLink),
      balance: parseFloat(values.balance),
      apr: parseFloat(values.apr),
      // minPayment stays monthly for the payoff math; a weekly or yearly debt also keeps what it
      // pays each time and when (utils/debtSchedule.js).
      minPayment: monthly ? parseFloat(values.minPayment) : perMonthFrom(parseFloat(values.payAmount), values.payFrequency),
      dueDay: monthly && values.dueDay !== '' && values.dueDay != null ? parseInt(values.dueDay, 10) : null,
      payFrequency: monthly ? null : values.payFrequency,
      payAmount: monthly ? null : parseFloat(values.payAmount),
      nextDue: monthly ? null : values.nextDue,
      // A promo rate (e.g. 0% for 18 months) is used until promoEnd, then the APR above.
      promoApr: promo ? (values.promoApr === '' ? 0 : parseFloat(values.promoApr)) : null,
      promoEnd: promo ? values.promoEnd : null,
      // Card, loan or pay-later: used by the lower-rate finder and card utilization. Blank = guess from the name.
      kind: values.kind || null,
      creditLimit: values.creditLimit !== '' && values.creditLimit != null ? parseFloat(values.creditLimit) : null,
      // Only sent when it changed, so saving a debt never unlinks a bill you didn't touch.
      ...(paidBy !== (linkedBill?.id ?? '') ? { paidByRecurringId: paidBy } : {}),
    });
  };

  const applyPreset = (preset) => {
    setValues((v) => ({ ...v, name: preset.label, apr: String(preset.apr), kind: preset.kind }));
    setErrors({});
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* The sheet's own title already says Add or Edit Debt. */}
      {note && <p className="text-xs text-slate-500 -mt-1">{note}</p>}

      {/* Quick presets */}
      {!isEditing && (
        <div className="flex flex-wrap gap-1 mb-1">
          {DEBT_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p)}
              className="text-xs px-2 py-1 rounded-lg bg-card border border-slate-200 text-slate-600 hover:border-blue-300 hover:text-blue-600 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {/* Name */}
        <div className="col-span-2">
          <label className="label" htmlFor="debt-debt-name">Debt Name</label>
          <input id="debt-debt-name"
            className={`input ${errors.name ? 'border-red-400 focus:ring-red-400' : ''}`}
            placeholder="Chase Sapphire, Student Loan…"
            value={values.name}
            onChange={set('name')}
            autoFocus={!isEditing}
          />
          {errors.name && <p className="text-xs text-red-500 mt-0.5">{errors.name}</p>}
        </div>

        {/* Balance */}
        <div>
          <label className="label" htmlFor="debt-balance">Balance ($)</label>
          <input id="debt-balance"
            className={`input ${errors.balance ? 'border-red-400' : ''}`}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            placeholder="2000"
            value={values.balance}
            onChange={set('balance')}
          />
          {errors.balance && (
            <p className="text-xs text-red-500 mt-0.5">{errors.balance}</p>
          )}
        </div>

        {/* APR */}
        <div>
          <label className="label" htmlFor="debt-apr">APR (%)</label>
          <input id="debt-apr"
            className={`input ${errors.apr ? 'border-red-400' : ''}`}
            type="number"
            inputMode="decimal"
            min="0"
            max="100"
            step="0.01"
            placeholder="18.99"
            value={values.apr}
            onChange={set('apr')}
          />
          {errors.apr && (
            <p className="text-xs text-red-500 mt-0.5">{errors.apr}</p>
          )}
        </div>

        {/* Kind and credit limit (optional) */}
        <div>
          <label className="label" htmlFor="debt-kind">Type</label>
          <select id="debt-kind" className="input" value={values.kind || ''} onChange={set('kind')}>
            <option value="">Auto</option>
            <option value="card">Credit card</option>
            <option value="loan">Loan</option>
            <option value="bnpl">Pay later</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="debt-limit">Credit limit ($)</label>
          <input
            id="debt-limit"
            className={`input ${errors.creditLimit ? 'border-red-400' : ''}`}
            type="number"
            min="0"
            step="1"
            inputMode="decimal"
            placeholder={values.kind && values.kind !== 'card' ? 'Cards only' : 'Optional'}
            disabled={Boolean(values.kind) && values.kind !== 'card'}
            value={values.creditLimit ?? ''}
            onChange={set('creditLimit')}
          />
          {errors.creditLimit && <p className="text-xs text-red-500 mt-0.5">{errors.creditLimit}</p>}
        </div>

        {/* Promo rate (optional) */}
        <div className="col-span-2">
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input type="checkbox" checked={promo} onChange={(e) => setPromo(e.target.checked)} />
            Has a promo rate for now, like 0% for 18 months
          </label>
        </div>
        {promo && (
          <>
            <div>
              <label className="label" htmlFor="debt-promo-apr">Promo APR (%)</label>
              <input id="debt-promo-apr"
                className={`input ${errors.promoApr ? 'border-red-400' : ''}`}
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                step="0.01"
                placeholder="0"
                value={values.promoApr}
                onChange={set('promoApr')}
              />
              {errors.promoApr && <p className="text-xs text-red-500 mt-0.5">{errors.promoApr}</p>}
            </div>
            <div>
              <label className="label" htmlFor="debt-promo-ends-on">Promo ends on</label>
              <input id="debt-promo-ends-on"
                className={`input ${errors.promoEnd ? 'border-red-400' : ''}`}
                type="date"
                value={values.promoEnd}
                onChange={set('promoEnd')}
              />
              {errors.promoEnd && <p className="text-xs text-red-500 mt-0.5">{errors.promoEnd}</p>}
            </div>
            <p className="col-span-2 text-xs text-slate-400 -mt-1">
              The payoff plan uses the promo rate until this date, then the APR above.
            </p>
          </>
        )}

        {/* Paid by a recurring payment: one link, seen from both sides (also on Recurring). */}
        {bills.length > 0 && (
          <div className="col-span-2">
            <label className="label" htmlFor="debt-paid-by">Paid by a recurring payment?</label>
            <select id="debt-paid-by" className="input" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
              <option value="">No</option>
              {bills.map((r) => (
                <option key={r.id} value={r.id}>{r.name} · ${Number(r.amount).toLocaleString('en-US')} {(FREQ_LABELS[r.frequency] ?? 'Monthly').toLowerCase()}</option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-0.5">
              {paidByBill
                ? `When it’s due and how much comes from ${paidByBill.name} on Recurring${billDebtIds(paidByBill).filter((id) => id !== initialValues?.id).length ? ', split with the other debts it pays' : ''}. Marking it paid there comes off this balance.`
                : 'Pick it if a bill on Recurring pays this debt, so it’s only counted once.'}
            </p>
          </div>
        )}

        <PayLinkField id="debt-pay-link" value={values.payLink ?? ''} onChange={set('payLink')} error={errors.payLink} />

        {/* How often it's paid */}
        <div className="col-span-2">
          <label className="label" htmlFor="debt-pay-frequency">Paid how often</label>
          <select id="debt-pay-frequency" className="input" value={values.payFrequency || 'monthly'} onChange={set('payFrequency')}>
            <option value="monthly">Monthly</option>
            <option value="weekly">Weekly</option>
            <option value="biweekly">Every 2 weeks</option>
            <option value="quarterly">Every 3 months</option>
            <option value="yearly">Yearly</option>
          </select>
        </div>

        {!monthly && (
          <>
            <div>
              <label className="label" htmlFor="debt-pay-amount">Payment {FREQ_TEXT[values.payFrequency]} ($)</label>
              <input id="debt-pay-amount"
                className={`input ${errors.payAmount ? 'border-red-400' : ''}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                placeholder="25"
                value={values.payAmount}
                onChange={set('payAmount')}
              />
              {errors.payAmount && <p className="text-xs text-red-500 mt-0.5">{errors.payAmount}</p>}
            </div>
            <div>
              <label className="label" htmlFor="debt-next-due">Next payment</label>
              <input id="debt-next-due"
                className={`input ${errors.nextDue ? 'border-red-400' : ''}`}
                type="date"
                value={values.nextDue || ''}
                onChange={set('nextDue')}
              />
              {errors.nextDue && <p className="text-xs text-red-500 mt-0.5">{errors.nextDue}</p>}
            </div>
            <p className="col-span-2 text-xs text-slate-400 -mt-1">
              {parseFloat(values.payAmount) > 0 ? `About $${perMonthFrom(parseFloat(values.payAmount), values.payFrequency).toLocaleString('en-US')} a month. ` : ''}Today’s payment plan puts each payment on the paycheck before it’s due.
            </p>
          </>
        )}

        {monthly && (
          <>
            {/* Min Payment */}
            <div className="col-span-2">
              <label className="label" htmlFor="debt-minimum-monthly-payment">Minimum Monthly Payment ($)</label>
              <input id="debt-minimum-monthly-payment"
                className={`input ${errors.minPayment ? 'border-red-400' : ''}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                placeholder="50"
                value={values.minPayment}
                onChange={set('minPayment')}
              />
              {errors.minPayment && (
                <p className="text-xs text-red-500 mt-0.5">{errors.minPayment}</p>
              )}
              {values.balance !== '' && values.apr !== '' && !values.minPayment && (
                <p className="text-xs text-slate-400 mt-0.5">
                  Tip: typical minimum is ~2% of balance
                </p>
              )}
            </div>

            {/* Due day (optional) — lets this debt get a payment reminder like bills do */}
            <div className="col-span-2">
              <label className="label" htmlFor="debt-payment-due-day-optional">Payment Due Day (optional)</label>
              <input id="debt-payment-due-day-optional"
                className={`input ${errors.dueDay ? 'border-red-400' : ''}`}
                type="number"
                inputMode="numeric"
                min="1"
                max="31"
                placeholder="e.g. 15"
                value={values.dueDay}
                onChange={set('dueDay')}
              />
              {errors.dueDay && <p className="text-xs text-red-500 mt-0.5">{errors.dueDay}</p>}
              <p className="text-xs text-slate-400 mt-0.5">
                Day of the month this payment is due — enables a reminder before it's due.
              </p>
            </div>
          </>
        )}
      </div>

      <div className="flex gap-2 pt-1">
        <button type="submit" className="btn-primary flex-1">
          {isEditing ? 'Save Changes' : 'Add Debt'}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">
          Cancel
        </button>
      </div>
    </form>
  );
}

import { useState } from 'react';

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
};

// Suggested debt types for quick fill
const DEBT_PRESETS = [
  { label: 'Credit Card', apr: 24.99, kind: 'card' },
  { label: 'Auto Loan', apr: 7.5, kind: 'loan' },
  { label: 'Student Loan', apr: 5.5, kind: 'loan' },
  { label: 'Personal Loan', apr: 12.0, kind: 'loan' },
  { label: 'Medical Debt', apr: 0, kind: 'loan' },
];

export function DebtForm({ initialValues, onSave, onCancel, isEditing = false }) {
  const [values, setValues] = useState({ ...DEFAULT_VALUES, ...(initialValues ?? {}), kind: initialValues?.kind ?? '', creditLimit: initialValues?.creditLimit ?? '', promoApr: initialValues?.promoApr ?? '', promoEnd: initialValues?.promoEnd ?? '' });
  const [promo, setPromo] = useState(Boolean(initialValues?.promoEnd));
  const [errors, setErrors] = useState({});

  const set = (field) => (e) =>
    setValues((v) => ({ ...v, [field]: e.target.value }));

  const validate = () => {
    const errs = {};
    if (!values.name.trim()) errs.name = 'Required';
    const bal = parseFloat(values.balance);
    if (isNaN(bal) || bal <= 0) errs.balance = 'Enter a positive balance';
    const apr = parseFloat(values.apr);
    if (isNaN(apr) || apr < 0 || apr > 100) errs.apr = '0–100%';
    const min = parseFloat(values.minPayment);
    if (isNaN(min) || min <= 0) errs.minPayment = 'Enter minimum payment';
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
      balance: parseFloat(values.balance),
      apr: parseFloat(values.apr),
      minPayment: parseFloat(values.minPayment),
      dueDay: values.dueDay !== '' && values.dueDay != null ? parseInt(values.dueDay, 10) : null,
      // A promo rate (e.g. 0% for 18 months) is used until promoEnd, then the APR above.
      promoApr: promo ? (values.promoApr === '' ? 0 : parseFloat(values.promoApr)) : null,
      promoEnd: promo ? values.promoEnd : null,
      // Card, loan or pay-later: used by the lower-rate finder and card utilization. Blank = guess from the name.
      kind: values.kind || null,
      creditLimit: values.creditLimit !== '' && values.creditLimit != null ? parseFloat(values.creditLimit) : null,
    });
  };

  const applyPreset = (preset) => {
    setValues((v) => ({ ...v, name: preset.label, apr: String(preset.apr), kind: preset.kind }));
    setErrors({});
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="text-xs font-semibold text-slate-600 mb-2">
        {isEditing ? 'Edit Debt' : 'Add New Debt'}
      </div>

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
            <option value="">Guess from the name</option>
            <option value="card">Credit card</option>
            <option value="loan">Loan</option>
            <option value="bnpl">Pay later (Klarna, Afterpay…)</option>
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
          {values.balance && values.apr && !values.minPayment && (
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

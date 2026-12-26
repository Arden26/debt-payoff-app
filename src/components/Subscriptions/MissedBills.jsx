import { useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { PayLink } from '../Shared/PayLink.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { fmt, todayISO, FREQ_LABELS, monthlyEquivalent } from '../../utils/formatters.js';
import { findMissedBills, unpaidMissed, monthsLabel, earlierMissedChoices } from '../../utils/missedBills.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Bills behind on payments (utils/missedBills.js). Nothing changes until the person picks:
 * add what's owed as a debt to pay back, say they paid them, or say they weren't owed.
 */
export function MissedBills() {
  const { state, dispatch } = useFinance();
  const missed = useMemo(() => findMissedBills(state), [state]);
  if (!missed.length) return null;
  const settle = (m, as) => dispatch({ type: 'SETTLE_MISSED_BILL', id: m.id, as });

  return (
    <div className="card needs-you p-4 space-y-3" data-testid="missed-bills">
      <div>
        <div className="eyebrow !text-attention">Missed payments</div>
        <p className="text-sm text-muted-foreground mt-1">
          {missed.length === 1 ? 'This bill wasn’t' : 'These bills weren’t'} marked paid when due. Add what you owe as a debt to pay back, so your
          plan and Safe to spend count it, or tell us you paid.
        </p>
      </div>
      <div className="divide-y divide-border">
        {missed.map((m) => (
          <div key={m.id} className="py-3 space-y-2">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">{m.name}</div>
                <div className="text-xs text-muted-foreground">
                  {plural(m.count, 'payment')} of {fmt.currency(m.amount)} ({(FREQ_LABELS[m.frequency] ?? 'Monthly').toLowerCase()}) missed since {fmt.dateShort(m.since)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-semibold text-foreground">{fmt.currency(m.owed)}</div>
                <div className="text-[11px] text-muted-foreground">owed</div>
              </div>
            </div>
            {m.paysDebt ? (
              <p className="text-xs text-muted-foreground">It pays a debt, so what’s behind is already in that debt’s balance.</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {m.debt
                  ? `Adds ${fmt.currency(m.owed)} to ${m.debt.name}. `
                  : `New debt “${m.name} (missed payments)”, no interest, paying back ${fmt.currency(Math.min(m.owed, monthlyEquivalent(m.amount, m.frequency)))} a month (you can change it). `}
                {m.name} then shows due {fmt.dateShort(m.next)}.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {!m.paysDebt && (
                <button onClick={() => settle(m, 'debt')} className="btn-primary !py-1.5 !px-3 text-xs">
                  {m.debt ? `Add ${fmt.currency(m.owed)} to debt` : 'Add as debt'}
                </button>
              )}
              <PayLink recurringId={m.id} name={m.name} className="text-primary" />
              <button onClick={() => settle(m, 'paid')} className="btn-secondary !py-1.5 !px-3 text-xs">
                I paid {m.count === 1 ? 'it' : 'these'}
              </button>
              <button onClick={() => settle(m, 'skip')} className="text-xs text-muted-foreground hover:text-foreground px-2">
                Not owed
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Pay back a bill's catch-up debt from Recurring. It's the same debt payment the Debt page
 * records, so both pages, Safe to spend and the plan move together.
 */
export function PayBackSheet({ billId, onClose }) {
  const { state } = useFinance();
  const item = state.recurringItems.find((r) => r.id === billId);
  const missed = item && unpaidMissed(state, item);
  if (!missed) return null;
  return <PayBack item={item} missed={missed} onClose={onClose} />;
}

function PayBack({ item, missed, onClose }) {
  const { state, dispatch } = useFinance();
  const { debt } = missed;
  const billName = item.name;
  const earlier = earlierMissedChoices(state, item);
  const [monthly, setMonthly] = useState(String(parseFloat(debt.minPayment) || ''));
  const saveMonthly = () => {
    const value = parseFloat(monthly);
    if (value > 0 && value !== parseFloat(debt.minPayment)) dispatch({ type: 'UPDATE_DEBT', payload: { ...debt, minPayment: value } });
    else setMonthly(String(parseFloat(debt.minPayment) || ''));
  };
  const balance = parseFloat(debt.balance) || 0;
  const suggested = Math.min(balance, parseFloat(debt.minPayment) || balance);
  const [amount, setAmount] = useState(String(Math.round(suggested * 100) / 100));
  const [date, setDate] = useState(todayISO());
  const value = Math.min(balance, parseFloat(amount) || 0);

  const save = (e) => {
    e.preventDefault();
    if (value <= 0) return;
    dispatch({ type: 'MAKE_DEBT_PAYMENT', debtId: debt.id, debtName: debt.name, amount: value, date, notes: `Paid back from Recurring (${billName})` });
    onClose();
  };

  return (
    <Modal title={`Pay back ${billName}`} onClose={onClose} size="sm">
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {fmt.currency(balance)} left on {debt.name}{missed.count > 0 ? ` (${monthsLabel(missed.dates)})` : ''}. This is recorded as a payment on that debt, so it shows on the Debt page too.
        </p>
        <PayLink debtId={debt.id} name={billName} label="Pay on their website" className="text-primary" />
        <div>
          <label htmlFor="payback-amount" className="label">Amount</label>
          <input id="payback-amount" className="input" type="number" inputMode="decimal" step="0.01" min="0.01" max={balance}
            value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label htmlFor="payback-date" className="label">Date</label>
          <input id="payback-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
          <button type="submit" className="btn-primary" disabled={value <= 0}>Pay {fmt.currency(value)}</button>
        </div>
      </form>
      <div className="mt-4 pt-4 border-t border-slate-100 space-y-4">
        <div>
          <label htmlFor="payback-monthly" className="label">Planned to pay back each month</label>
          <input id="payback-monthly" className="input" type="number" inputMode="decimal" step="0.01" min="0.01"
            value={monthly} onChange={(e) => setMonthly(e.target.value)} onBlur={saveMonthly} />
          <p className="text-xs text-slate-400 mt-0.5">This is on top of the regular {billName} payment. Lower it if both is too much.</p>
        </div>
        {earlier.length > 0 && <EarlierMonth item={item} choices={earlier} each={missed.each} />}
      </div>
    </Modal>
  );
}

/** Months from before the app was counting: you say which you missed; nothing is added by itself. */
function EarlierMonth({ item, choices, each }) {
  const { dispatch } = useFinance();
  const [date, setDate] = useState('');
  const picked = choices.find((c) => c.date === date);
  const add = () => {
    dispatch({ type: 'ADD_MISSED_MONTH', id: item.id, date });
    setDate('');
  };
  return (
    <div>
      <label htmlFor="payback-earlier" className="label">Missed an earlier month too?</label>
      <div className="flex gap-2">
        <select id="payback-earlier" className="input flex-1 min-w-0" value={picked ? date : ''} onChange={(e) => setDate(e.target.value)}>
          <option value="">Pick a month</option>
          {choices.map((c) => <option key={c.date} value={c.date}>{c.label}</option>)}
        </select>
        <button type="button" className="btn-secondary whitespace-nowrap" disabled={!picked} onClick={add}>Add {fmt.currency(each)}</button>
      </div>
      <p className="text-xs text-slate-400 mt-0.5">Only months you didn’t pay. Leave paid ones alone.</p>
    </div>
  );
}

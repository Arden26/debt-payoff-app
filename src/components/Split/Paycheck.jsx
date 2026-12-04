import { useEffect, useMemo, useState } from 'react';
import { Divide, X, Check } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { fmt, todayISO } from '../../utils/formatters.js';
import { getPriorityOrder } from '../../utils/debtCalc.js';

/**
 * Planning a paycheck in one go: log your pay, split it, then turn the Savings and Debt rows
 * into a savings contribution and a debt payment.
 */

const EVENT = 'financeos:paycheck';
const KEY = 'financeos_split_amount';

/** Call after logging income: offers to split it. */
export function offerSplit(amount) {
  if (!(amount > 0)) return;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { amount } }));
}

/** The amount handed to the split calculator by "Split it", read once. */
export function takeSplitAmount() {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v ? Number(v) : 0;
  } catch { return 0; }
}

/** "You logged $X pay. Split it?" Shown for a few seconds after logging income. */
export function PaycheckPrompt() {
  const [amount, setAmount] = useState(0);

  useEffect(() => {
    const on = (e) => setAmount(e.detail?.amount || 0);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  useEffect(() => {
    if (!amount) return undefined;
    const t = setTimeout(() => setAmount(0), 15000);
    return () => clearTimeout(t);
  }, [amount]);

  if (!amount) return null;

  function split() {
    try { sessionStorage.setItem(KEY, String(amount)); } catch { /* private mode */ }
    setAmount(0);
    if (window.location.hash === '#/split') window.dispatchEvent(new Event('hashchange'));
    else window.location.hash = '/split';
  }

  return (
    <div
      role="status"
      className="fixed z-40 left-1/2 -translate-x-1/2 bottom-[calc(6.5rem+env(safe-area-inset-bottom,0px))] md:bottom-6 w-[calc(100%-2rem)] max-w-md card p-3 pl-4 flex items-center gap-3 shadow-xl animate-fade-in"
    >
      <Divide className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
      <p className="flex-1 min-w-0 text-sm text-foreground">
        You logged <b className="font-semibold">{fmt.currency(amount)}</b> pay. Split it by your plan?
      </p>
      <button onClick={split} className="btn-primary text-xs shrink-0">Split it</button>
      <button onClick={() => setAmount(0)} aria-label="Not now" className="p-1.5 text-muted-foreground hover:text-foreground shrink-0">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

/**
 * Under your plan's split: log the Savings row to a goal and the Debt row as a payment, in one
 * tap. Amounts can be changed first. Nothing is logged until you press the button.
 */
export function PaycheckActions({ parts, planLabel }) {
  const { state, dispatch } = useFinance();
  const goals = useMemo(() => (state.savingsGoals || []).filter((g) => (g.currentAmount || 0) < (g.targetAmount || 0)), [state.savingsGoals]);
  const debts = useMemo(() => {
    const active = (state.debts || []).filter((d) => parseFloat(d.balance) > 0)
      .map((d) => ({ ...d, balance: parseFloat(d.balance), apr: parseFloat(d.apr) || 0 }));
    return getPriorityOrder(active, state.settings.debtStrategy);
  }, [state.debts, state.settings.debtStrategy]);

  const savingsRow = parts.find((p) => p.id === 'savings')?.amount || 0;
  const debtRow = parts.find((p) => p.id === 'debt')?.amount || 0;

  const [goalId, setGoalId] = useState('');
  const [debtId, setDebtId] = useState('');
  const [save, setSave] = useState('');
  const [pay, setPay] = useState('');
  const [done, setDone] = useState('');

  // New amounts from the split fill the boxes (until you type your own).
  useEffect(() => { setSave(savingsRow ? String(savingsRow) : ''); setDone(''); }, [savingsRow]);
  useEffect(() => { setPay(debtRow ? String(debtRow) : ''); setDone(''); }, [debtRow]);

  const goal = goals.find((g) => g.id === goalId) ?? goals[0];
  const debt = debts.find((d) => d.id === debtId) ?? debts[0];
  const saveAmt = Math.max(0, Number(save) || 0);
  const payAmt = Math.max(0, Number(pay) || 0);
  const goalRoom = goal ? Math.max(0, goal.targetAmount - (goal.currentAmount || 0)) : 0;

  if (!goals.length && !debts.length) return null;
  if (!savingsRow && !debtRow) return null;

  function logIt() {
    const said = [];
    if (goal && saveAmt > 0) {
      const amount = Math.min(saveAmt, goalRoom);
      dispatch({ type: 'CONTRIBUTE_SAVINGS', goalId: goal.id, goalName: goal.name, amount });
      said.push(`${fmt.currency(amount)} to ${goal.name}`);
    }
    if (debt && payAmt > 0) {
      dispatch({ type: 'MAKE_DEBT_PAYMENT', debtId: debt.id, debtName: debt.name, amount: Math.min(payAmt, debt.balance), date: todayISO(), notes: `From your ${planLabel} split` });
      said.push(`${fmt.currency(Math.min(payAmt, debt.balance))} paid on ${debt.name}`);
    }
    setDone(said.length ? `Logged ${said.join(' and ')}.` : '');
  }

  const field = 'h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <section className="card p-5 space-y-3 max-w-xl" aria-label="Put this split into action">
      <div>
        <div className="eyebrow">Put it into action</div>
        <p className="text-sm text-muted-foreground mt-1">
          Log the Savings and Debt rows of your {planLabel} plan now, so your goals and balances match what you set aside. Change the amounts first if you need to.
        </p>
      </div>

      {goals.length > 0 && savingsRow > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-16 text-muted-foreground">Save</span>
          <input aria-label="Amount to save" inputMode="decimal" value={save} onChange={(e) => { setSave(e.target.value.replace(/[^\d.]/g, '')); setDone(''); }} className={`${field} w-24 tabular-nums`} />
          <span className="text-muted-foreground">into</span>
          <select aria-label="Savings goal" value={goal?.id} onChange={(e) => setGoalId(e.target.value)} className={`${field} min-w-0 flex-1`}>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.name} ({fmt.currency(g.targetAmount - (g.currentAmount || 0))} to go)</option>)}
          </select>
          {saveAmt > goalRoom && <span className="basis-full text-xs text-muted-foreground">Only {fmt.currency(goalRoom)} is left to reach this goal, so that’s what will be added.</span>}
        </div>
      )}

      {debts.length > 0 && debtRow > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-16 text-muted-foreground">Pay</span>
          <input aria-label="Amount to pay" inputMode="decimal" value={pay} onChange={(e) => { setPay(e.target.value.replace(/[^\d.]/g, '')); setDone(''); }} className={`${field} w-24 tabular-nums`} />
          <span className="text-muted-foreground">on</span>
          <select aria-label="Debt" value={debt?.id} onChange={(e) => setDebtId(e.target.value)} className={`${field} min-w-0 flex-1`}>
            {debts.map((d, i) => <option key={d.id} value={d.id}>{d.name}{i === 0 ? ' (next in your strategy)' : ''}</option>)}
          </select>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button onClick={logIt} disabled={Boolean(done) || !(saveAmt > 0 || payAmt > 0)} className="btn-primary text-xs disabled:opacity-50">Log these</button>
        {done && <span className="flex items-center gap-1.5 text-sm text-income"><Check className="w-4 h-4" /> {done}</span>}
      </div>
    </section>
  );
}

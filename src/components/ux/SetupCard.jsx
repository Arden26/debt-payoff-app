import { Check, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { InstallLink } from '../Install/InstallSteps.jsx';

/**
 * A short "get set up" list on Today for a new account, until it's done. Safe to spend, the plan
 * and the payoff date all need these three things, and nothing else says so.
 */
export function SetupCard({ go, onAdd }) {
  const { state, dispatch } = useFinance();
  const s = state.settings;
  const steps = [
    { key: 'cash', done: Boolean(s.onHand), title: 'Add what you have now', hint: 'Cash and checking. Safe to spend starts from it.', act: () => go('plan') },
    { key: 'income', done: state.transactions.some((t) => t.type === 'income'), title: 'Log your pay', hint: 'One paycheck is enough to start. Or import a bank CSV.', act: () => onAdd({ type: 'income' }) },
    { key: 'debt', done: state.debts.length > 0 || Boolean(s.noDebts), title: 'Add your debts', hint: 'For a payoff date and plan. No debts? Tap Skip.', act: () => go('debt'), skip: () => dispatch({ type: 'UPDATE_SETTINGS', payload: { noDebts: true } }) },
  ];
  const left = steps.filter((x) => !x.done).length;
  // Someone who has been using the app for a while doesn't need telling.
  if (left === 0 || s.setupDismissed || (state.transactions.length >= 12 && left < 3)) return null;
  const dismiss = () => dispatch({ type: 'UPDATE_SETTINGS', payload: { setupDismissed: true } });
  return (
    <section className="ux-setup" aria-label="Get set up">
      <header><h2>Get set up</h2><span>{steps.length - left} of {steps.length}</span>
        <button type="button" onClick={dismiss} aria-label="Hide set up list"><X size={16} /></button></header>
      <ol>
        {steps.map((x) => (
          <li key={x.key} className={x.done ? 'is-done' : ''}>
            <span className="ux-setup-tick" aria-hidden="true">{x.done && <Check size={14} strokeWidth={3} />}</span>
            <button type="button" className="ux-setup-main" onClick={x.act} disabled={x.done}><b>{x.title}</b>{!x.done && <small>{x.hint}</small>}</button>
            {!x.done && x.skip && <button type="button" className="ux-setup-skip" onClick={x.skip}>Skip</button>}
          </li>
        ))}
      </ol>
      <InstallLink className="ux-setup-install" />
    </section>
  );
}

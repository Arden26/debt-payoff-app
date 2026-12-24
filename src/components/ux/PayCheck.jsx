import { useFinance } from '../../context/FinanceContext.jsx';
import { paymentsToConfirm } from '../../utils/payCheck.js';
import { showUndo } from '../../lib/undo.js';
import { haptic } from '../../lib/native.js';
import { money } from '../../aura/model.js';

const day = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** "Did you pay this?" on Today: one passed due date at a time (utils/payCheck.js). */
export function PayCheck({ className = '' }) {
  const { state, dispatch } = useFinance();
  const [ask] = paymentsToConfirm(state);
  if (!ask) return null;

  function answer(kind, message) {
    const slices = { debts: state.debts, transactions: state.transactions, recurringItems: state.recurringItems };
    dispatch({ type: 'CONFIRM_DEBT_DUE', debtId: ask.debtId, due: ask.due, amount: ask.amount, answer: kind });
    haptic();
    showUndo(message, () => dispatch({ type: 'RESTORE_SLICES', slices }));
  }

  return (
    <section className={`ux-ask ${className}`} aria-label="Did you pay this?">
      <h2>Did you pay {ask.name}?</h2>
      <p>{money(ask.amount, { cents: ask.amount % 1 !== 0 })} was due {day(ask.due)} and nothing is logged for it.</p>
      <div>
        {ask.canLog ? (
          <>
            <button type="button" className="is-main" onClick={() => answer('log', 'Payment logged')}>Yes, log it</button>
            <button type="button" onClick={() => answer('counted', 'Marked as paid')}>Yes, balance is already right</button>
          </>
        ) : (
          <button type="button" className="is-main" onClick={() => answer('counted', 'Marked as paid')}>Yes, I paid it</button>
        )}
        <button type="button" onClick={() => answer('missed', 'Marked as late')}>No, not yet</button>
      </div>
    </section>
  );
}

import { useMemo } from 'react';
import { CreditCard, ShoppingBag } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { untrackedDebtAccounts, debtFromAccount } from '../../utils/bankSync.js';
import { detectKlarnaPlans, debtFromKlarna } from '../../utils/klarna.js';
import { fmt, todayISO } from '../../utils/formatters.js';

/**
 * "Found in your banks": connected cards and loans not tracked as debts yet, and Klarna
 * pay-in-4 plans spotted in transactions. One tap adds each to the payoff plan.
 */
export function DebtSuggestions() {
  const { state, dispatch } = useFinance();
  const dismissedKlarna = state.settings.dismissedKlarna || [];

  const accounts = useMemo(() => untrackedDebtAccounts(state), [state]);
  const klarna = useMemo(() => {
    const tracked = new Set(state.debts.map((d) => d.klarnaKey).filter(Boolean));
    return detectKlarnaPlans(state.transactions, todayISO())
      .filter((p) => !tracked.has(p.key) && !dismissedKlarna.includes(p.key));
  }, [state.transactions, state.debts, dismissedKlarna]);

  if (!accounts.length && !klarna.length) return null;

  const add = (debt) => dispatch({ type: 'ADD_DEBT', payload: debt });

  return (
    <div className="rounded-xl border border-attention/40 bg-attention/5 p-3 space-y-2 mb-3">
      <div className="eyebrow !text-attention px-1">Found in your banks</div>
      <ul className="divide-y divide-border">
        {accounts.map((a) => (
          <li key={a.id} className="flex items-start gap-3 py-2.5 px-1">
            <CreditCard className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground break-words">
                {a.shortName || a.name}{a.mask ? ` ••${a.mask}` : ''}
              </div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {fmt.currency(Math.abs(a.balance || 0))} owed
                {a.liability?.apr != null ? ` · ${a.liability.apr}% APR` : ''}
                {a.liability?.minPayment != null ? ` · min ${fmt.currency(a.liability.minPayment)}` : ''}
              </div>
            </div>
            <button onClick={() => add(debtFromAccount(a))} className="btn-secondary !py-1 !px-3 text-xs">Track</button>
            <button
              onClick={() => dispatch({ type: 'IGNORE_BANK_ACCOUNT', itemId: a.itemId, accountId: a.id })}
              className="text-xs text-muted-foreground hover:text-foreground"
              aria-label={`Don't track ${a.shortName || a.name}`}
            >
              Ignore
            </button>
          </li>
        ))}
        {klarna.map((p) => (
          <li key={p.key} className="flex items-start gap-3 py-2.5 px-1">
            <ShoppingBag className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-foreground break-words">
                Klarna · {fmt.currencyExact(p.amount)} {p.cadence === 'biweekly' ? 'every 2 weeks' : 'a month'}
              </div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {p.total ? `${p.paid} of ${p.total} paid · ${fmt.currencyExact(p.leftToPay)} left` : `${p.paid} paid so far`}
                {` · next ~${fmt.dateShort(p.nextDate)}`}
                {p.guess ? ' · might be a one-off' : ''}
              </div>
            </div>
            <button onClick={() => add(debtFromKlarna(p))} className="btn-secondary !py-1 !px-3 text-xs">Track</button>
            <button
              onClick={() => dispatch({ type: 'UPDATE_SETTINGS', payload: { dismissedKlarna: [...dismissedKlarna, p.key] } })}
              className="text-xs text-muted-foreground hover:text-foreground"
              aria-label="Ignore this Klarna plan"
            >
              Ignore
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

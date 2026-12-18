import { useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { fmt } from '../../utils/formatters.js';
import { recurringChecks } from '../../utils/recurringLink.js';

/**
 * Bank payments that look like a recurring bill but at a different amount (utils/recurringLink.js).
 * You say: it's right (counts as the bill), update the bill to this amount, or it's not this bill.
 */
export function RecurringChecks() {
  const { state, dispatch } = useFinance();
  const checks = useMemo(() => recurringChecks(state), [state]);
  if (!checks.length) return null;
  const answer = (c, as) => dispatch({ type: 'RESOLVE_RECURRING_CHECK', id: c.txn.id, as });

  return (
    <div className="card needs-you p-4 space-y-3" data-testid="recurring-checks">
      <div>
        <div className="eyebrow !text-attention">Check these payments</div>
        <p className="text-sm text-muted-foreground mt-1">
          {checks.length === 1 ? 'This bank payment looks like a bill' : 'These bank payments look like bills'} on Recurring, but the amount doesn’t match.
        </p>
      </div>
      <div className="divide-y divide-border">
        {checks.map((c) => (
          <div key={c.txn.id} className="py-3 space-y-2">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground truncate">{c.txn.name}</div>
                <div className="text-xs text-muted-foreground">
                  {fmt.dateShort(c.txn.date)} · {c.item.name} is {fmt.currencyExact(c.item.amount)}, this is {fmt.currencyExact(Math.abs(c.diff))} {c.diff > 0 ? 'more' : 'less'}
                  {c.linked ? '. Counted as paid for now.' : '. Not counted yet.'}
                </div>
              </div>
              <div className="text-right text-sm font-semibold text-foreground">{fmt.currencyExact(c.txn.amount)}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => answer(c, 'right')} className="btn-primary !py-1.5 !px-3 text-xs" aria-label={`It's ${c.item.name}, keep the bill at ${fmt.currencyExact(c.item.amount)}`}>
                It’s {c.item.name}
              </button>
              <button onClick={() => answer(c, 'fix')} className="btn-secondary !py-1.5 !px-3 text-xs">
                Update bill to {fmt.currencyExact(c.txn.amount)}
              </button>
              <button onClick={() => answer(c, 'not')} className="text-xs text-muted-foreground hover:text-foreground px-2">
                Not this bill
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

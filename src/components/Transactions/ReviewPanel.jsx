import { useState } from 'react';
import { Landmark, Copy, Check, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { INCOME_CATEGORIES } from '../../utils/categoryConfig.js';
import { fmt } from '../../utils/formatters.js';
import { CardHead } from '../ui/layout.jsx';

/**
 * Activity → To review: bank deposits waiting to be confirmed as income, and transactions
 * that look like they were recorded twice.
 */
export function ReviewPanel({ duplicates }) {
  const { state } = useFinance();
  const inbox = state.bankInbox || [];

  if (!inbox.length && !duplicates.length) {
    return (
      <div className="card p-6 text-center space-y-1">
        <Check className="w-6 h-6 text-income mx-auto" />
        <p className="text-sm font-semibold text-foreground">All clear</p>
        <p className="text-xs text-muted-foreground">No bank deposits to check and no duplicates found.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {inbox.length > 0 && <Deposits inbox={inbox} />}
      {duplicates.length > 0 && <Duplicates groups={duplicates} />}
    </div>
  );
}

function Deposits({ inbox }) {
  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${inbox.length} waiting`} title="Bank deposits" />
      <p className="text-xs text-muted-foreground -mt-1">
        Money that came into your bank accounts. Count it as income, or skip it if it’s a transfer, refund or
        cash you already recorded.
      </p>
      <ul className="divide-y divide-border">
        {inbox.map((t) => <DepositRow key={t.id} item={t} />)}
      </ul>
    </section>
  );
}

function DepositRow({ item }) {
  const { dispatch } = useFinance();
  const [category, setCategory] = useState(INCOME_CATEGORIES.some((c) => c.name === item.category) ? item.category : 'Other');
  return (
    <li className="py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <Landmark className="w-4 h-4 text-muted-foreground shrink-0" />
      <div className="flex-1 min-w-[140px]">
        <div className="text-sm font-semibold text-foreground break-words">{item.name}</div>
        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{fmt.dateShort(item.date)}</div>
      </div>
      <span className="text-sm font-semibold text-income tabular-nums">+{fmt.currencyExact(item.amount)}</span>
      <div className="flex items-center gap-2 w-full sm:w-auto">
        <select
          aria-label={`Category for ${item.name}`}
          className="input !py-1 text-xs flex-1 sm:w-32"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {INCOME_CATEGORIES.map((c) => <option key={c.name} value={c.name}>{c.icon} {c.name}</option>)}
        </select>
        <button onClick={() => dispatch({ type: 'APPROVE_INCOME', id: item.id, category })} className="btn-primary !py-1 !px-3 text-xs shrink-0">
          Income
        </button>
        <button
          onClick={() => dispatch({ type: 'IGNORE_INCOME', id: item.id })}
          className="btn-secondary !py-1 !px-3 text-xs shrink-0"
          title="Not income: don’t count it"
        >
          Skip
        </button>
      </div>
    </li>
  );
}

function Duplicates({ groups }) {
  const { dispatch } = useFinance();
  return (
    <section className="card p-4 md:p-5 space-y-3">
      <CardHead eyebrow={`${groups.length} found`} title="Possible duplicates" />
      <p className="text-xs text-muted-foreground -mt-1">
        These look like the same transaction recorded more than once. Removing the extra keeps one copy, with
        your name, category and notes.
      </p>
      <ul className="space-y-2.5">
        {groups.map((g) => {
          const first = g.items[0];
          return (
            <li key={g.key} className="rounded-xl bg-muted/40 p-3 space-y-2">
              <div className="flex items-start gap-3">
                <Copy className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-foreground break-words">
                    {first.name} <span className="text-muted-foreground font-normal">× {g.items.length}</span>
                  </div>
                  <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {g.items.map((t) => fmt.dateShort(t.date)).join(' · ')} · {first.category}
                    {g.kind === 'bank' ? ' · you entered it and the bank has it too' : ''}
                  </div>
                </div>
                <span className={`text-sm font-semibold tabular-nums ${first.type === 'income' ? 'text-income' : 'text-foreground'}`}>
                  {first.type === 'income' ? '+' : '−'}{fmt.currencyExact(first.amount)}
                </span>
              </div>
              <div className="flex gap-2 justify-end">
                <button onClick={() => dispatch({ type: 'KEEP_DUPLICATE', key: g.key })} className="btn-secondary !py-1 !px-3 text-xs flex items-center gap-1">
                  <X className="w-3.5 h-3.5" /> Keep all
                </button>
                <button onClick={() => dispatch({ type: 'MERGE_DUPLICATE', group: g })} className="btn-primary !py-1 !px-3 text-xs flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Remove extra
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

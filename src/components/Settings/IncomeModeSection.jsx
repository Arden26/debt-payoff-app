import { useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { INCOME_MODES, incomeMode, untaggedIncome, findSameMoney } from '../../utils/incomeSource.js';
import { incomeAverage } from '../../utils/incomePlan.js';
import { fmt } from '../../utils/formatters.js';
import { cn } from '../../lib/utils.js';
import { FoldRow } from './FoldRow.jsx';

/**
 * Settings → Main income: cash, bank deposits, or both. Decides which income entries count
 * everywhere (Today, Activity, What you can afford, the split calculator). Changing it never deletes
 * anything; totals just recompute. Each option shows what your average would be with it.
 */
export function IncomeModeSection() {
  const { state, dispatch } = useFinance();
  const mode = incomeMode(state.settings);
  const untagged = useMemo(() => untaggedIncome(state.transactions), [state.transactions]);
  const averages = useMemo(() => Object.fromEntries(INCOME_MODES.map((m) => [
    m.id,
    incomeAverage(state.transactions, new Date(), { ...state.settings, incomeMode: m.id }),
  ])), [state.transactions, state.settings]);
  const toCheck = useMemo(() => findSameMoney(state.transactions, state.settings).length, [state.transactions, state.settings]);
  const hasIncome = Object.values(averages).some((a) => a.entries > 0);

  const now = averages[mode];
  const summary = [
    INCOME_MODES.find((m) => m.id === mode)?.label,
    hasIncome && `${now?.entries > 0 ? fmt.currency(now.weekly) : '$0'}/wk`,
    mode === 'mixed' && toCheck > 0 && `${toCheck} to check`,
    untagged.length > 0 && `${untagged.length} to mark`,
  ].filter(Boolean).join(' · ');

  const pick = (id) => dispatch({ type: 'UPDATE_SETTINGS', payload: { incomeMode: id } });
  const tagAll = (source) => dispatch({ type: 'SET_INCOME_SOURCE', ids: untagged.map((t) => t.id), source });

  return (
    <section>
      <FoldRow className="card px-4 py-2" title="Main income" value={summary}>
      <p className="text-xs text-muted-foreground">
        How you get paid. It decides which income counts, so the same money isn’t counted twice. Change it anytime:
        nothing is deleted, totals just update.
      </p>

      <div role="radiogroup" aria-label="Main income" className="grid gap-2 sm:grid-cols-3">
        {INCOME_MODES.map((m) => {
          const avg = averages[m.id];
          const on = mode === m.id;
          return (
            <button
              key={m.id}
              role="radio"
              aria-checked={on}
              onClick={() => pick(m.id)}
              className={cn(
                'card p-3.5 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on ? 'ring-2 ring-primary' : 'hover:ring-1 hover:ring-foreground/30'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{m.label}</span>
                {hasIncome && (
                  <span className="font-mono text-xs tabular-nums text-income">
                    {avg.entries > 0 ? `${fmt.currency(avg.weekly)}/wk` : '$0/wk'}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-1">{m.hint}</p>
            </button>
          );
        })}
      </div>
      {hasIncome && (
        <p className="text-xs text-muted-foreground px-1">
          Amounts are your average weekly income over the last 13 weeks with each choice.
          {mode === 'mixed' && toCheck > 0 && ` ${toCheck} bank deposit${toCheck === 1 ? '' : 's'} might be cash you already logged and ${toCheck === 1 ? 'isn’t' : 'aren’t'} counted until you check ${toCheck === 1 ? 'it' : 'them'} in Activity → To review.`}
        </p>
      )}

      {untagged.length > 0 && (
        <div className="card p-3.5 flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted-foreground flex-1 min-w-[200px]">
            {untagged.length} income {untagged.length === 1 ? 'entry' : 'entries'} you added before this setting {untagged.length === 1 ? 'doesn’t' : 'don’t'} say
            cash or bank, so {untagged.length === 1 ? 'it counts' : 'they count'} with every choice. Mark {untagged.length === 1 ? 'it' : 'them all'} as:
          </p>
          <button onClick={() => tagAll('cash')} className="btn-secondary !py-1 !px-3 text-xs">Cash</button>
          <button onClick={() => tagAll('bank')} className="btn-secondary !py-1 !px-3 text-xs">Bank</button>
        </div>
      )}
      </FoldRow>
    </section>
  );
}

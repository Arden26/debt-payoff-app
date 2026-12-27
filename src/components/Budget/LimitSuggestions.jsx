import { useEffect, useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { fmt } from '../../utils/formatters.js';
import { Collapsible } from '../ux/Collapsible.jsx';
import { cn } from '../../lib/utils.js';

/**
 * "Suggested limits": a limit for each category from what you actually spend, which you tick
 * and confirm to replace the current ones. Below it, ways to cut costs and pay debt faster.
 */
export function LimitSuggestions({ suggestions: s }) {
  const { state, dispatch } = useFinance();
  const [movedToDebt, setMovedToDebt] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState(null); // how many were just applied

  const changedKey = s.changed.map((r) => `${r.name}:${r.suggested}`).join('|');
  // Everything that differs starts ticked; re-tick when the suggestions change.
  useEffect(() => { setPicked(new Set(s.changed.map((r) => r.name))); }, [changedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = useMemo(() => {
    const now = s.changed.filter((r) => picked.has(r.name)).reduce((t, r) => t + r.current, 0);
    const next = s.changed.filter((r) => picked.has(r.name)).reduce((t, r) => t + r.suggested, 0);
    return { now, next };
  }, [s.changed, picked]);

  if (!s.ready) return null;

  const toggle = (name) => setPicked((p) => {
    const next = new Set(p);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const apply = () => {
    const limits = Object.fromEntries(s.changed.filter((r) => picked.has(r.name)).map((r) => [r.name, r.suggested]));
    if (!Object.keys(limits).length) return;
    dispatch({ type: 'SET_BUDGET_LIMITS', payload: { limits } });
    setApplied(Object.keys(limits).length);
  };

  // Same as Debt payoff's extra payment: on top of minimums, every month.
  const addToDebt = () => {
    const extra = (parseFloat(state.settings?.extraDebtPayment) || 0) + Math.round(s.freed);
    dispatch({ type: 'UPDATE_SETTINGS', payload: { extraDebtPayment: extra } });
    setMovedToDebt(true);
  };

  const source = `From your last ${s.weeks} week${s.weeks === 1 ? '' : 's'} of spending${s.planLabel ? ` and your ${s.planLabel} plan` : ''}.`;

  return (
    <div className="space-y-3">
      <section className={cn('card px-4 py-4 space-y-3', s.changed.length > 0 && 'needs-you')} aria-labelledby="limit-suggest-title">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="eyebrow">Suggested limits</div>
            <h3 id="limit-suggest-title" className="font-display text-lg leading-tight tracking-tight text-foreground mt-0.5">
              {s.changed.length
                ? `${s.changed.length} limit${s.changed.length === 1 ? '' : 's'} could use an update`
                : 'Your limits match your spending'}
            </h3>
            {open && <p className="text-xs text-muted-foreground mt-1">{source} Nothing changes until you confirm.</p>}
          </div>
          {s.changed.length > 0 && (
            <button
              onClick={() => setOpen((o) => !o)}
              className="text-xs font-semibold text-muted-foreground hover:text-foreground shrink-0 px-2 py-1 -my-1 rounded-md hover:bg-muted"
              aria-expanded={open}
            >
              {open ? 'Hide' : 'Review'}
            </button>
          )}
        </div>

        {applied != null && !s.changed.length && (
          <p className="text-sm text-income">Updated {applied} limit{applied === 1 ? '' : 's'}. Suggestions refresh as you spend.</p>
        )}

        {open && s.changed.length > 0 && (
          <>
            <ul className="divide-y divide-border -mx-1">
              {s.changed.map((r) => {
                const on = picked.has(r.name);
                const up = r.suggested > r.current;
                return (
                  <li key={r.name}>
                    <label className="flex items-start gap-3 px-1 py-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggle(r.name)}
                        className="mt-1.5 h-4 w-4 accent-[rgb(var(--primary))] shrink-0"
                        aria-label={`Use suggested ${r.name} limit`}
                      />
                      <span className="w-7 h-7 rounded-full flex items-center justify-center text-sm shrink-0" style={{ backgroundColor: `${r.color}29` }}>{r.icon}</span>
                      <span className="flex-1 min-w-0">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-foreground truncate">{r.name}</span>
                          <span className="text-sm tabular-nums shrink-0">
                            <span className="text-muted-foreground line-through decoration-1">
                              {r.current > 0 ? fmt.currency(r.current) : 'no limit'}
                            </span>
                            <span className="text-muted-foreground"> → </span>
                            <span className={cn('font-semibold', up ? 'text-foreground' : 'text-income')}>{fmt.currency(r.suggested)}</span>
                          </span>
                        </span>
                        <span className="block text-xs text-muted-foreground mt-0.5">{r.reason}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-muted-foreground tabular-nums">
                {picked.size
                  ? `${picked.size} selected · ${fmt.currency(total.now)} → ${fmt.currency(total.next)} a month`
                  : 'Tick the ones you want to use'}
              </span>
              <button
                onClick={apply}
                disabled={!picked.size}
                className="btn-primary text-sm px-4 py-2 rounded-full disabled:opacity-50"
              >
                Use {picked.size === s.changed.length ? 'all' : picked.size || ''} suggested limit{picked.size === 1 ? '' : 's'}
              </button>
            </div>
          </>
        )}
      </section>

      {s.tips.length > 0 && (
        <Collapsible title="Ways to cut costs" value={`${s.tips.length} idea${s.tips.length === 1 ? '' : 's'}${s.freed > 0 ? ` · about ${fmt.currency(s.freed)} a month` : ''}`}>
          <ul className="space-y-2.5">
            {s.tips.map((t) => (
              <li key={t.id} className="flex gap-3">
                <span className="w-1.5 h-1.5 rounded-full bg-primary mt-2 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{t.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t.body}</p>
                  {t.id === 'freed-to-debt' && (
                    movedToDebt
                      ? <p className="text-xs text-income font-semibold mt-1.5">Added to your extra debt payment.</p>
                      : (
                        <button onClick={addToDebt} className="btn-secondary text-xs px-3 py-1.5 mt-2">
                          Add {fmt.currency(t.amount)} to my extra debt payment
                        </button>
                      )
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Collapsible>
      )}
    </div>
  );
}

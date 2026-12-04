import { useState, useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { fmt, monthISO } from '../../utils/formatters.js';
import { PageHeader, StatTile, MonthStepper } from '../ui/layout.jsx';
import { effectiveBudgetLimit, isDebtPayment, DEBT_CATEGORY } from '../../utils/debtLink.js';
import { suggestLimits } from '../../utils/limitSuggest.js';
import { LimitSuggestions } from './LimitSuggestions.jsx';
import { useTheme } from '../../hooks/useTheme.js';

export function BudgetView() {
  const { state, dispatch } = useFinance();
  const [month, setMonth] = useState(monthISO(new Date()));
  const [editingLimit, setEditingLimit] = useState(null); // { name, limit }
  const { layout } = useTheme();

  const changeMonth = (dir) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + dir, 1);
    setMonth(monthISO(d));
  };

  // Actual spending per category this month
  const spentByCategory = useMemo(() => {
    const map = {};
    state.transactions
      .filter((t) => t.type === 'expense' && t.date?.startsWith(month))
      // A payment linked to a debt counts as a debt payment, whatever its category says.
      .forEach((t) => { const c = isDebtPayment(t) ? DEBT_CATEGORY : t.category; map[c] = (map[c] || 0) + t.amount; });
    return map;
  }, [state.transactions, month]);

  // Debt Payment follows your debts (minimums + extra) until you set your own limit.
  const limits = useMemo(
    () => Object.fromEntries(state.budgetCategories.map((c) => [c.name, effectiveBudgetLimit(c, state)])),
    [state.budgetCategories, state.debts, state.settings] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Suggested limits from what you actually spend (last 13 weeks), shown above the grid.
  const suggestions = useMemo(
    () => suggestLimits(state),
    [state.transactions, state.debts, state.settings, state.budgetCategories, state.recurringItems] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const suggestedFor = useMemo(
    () => Object.fromEntries(suggestions.rows.map((r) => [r.name, r])),
    [suggestions]
  );
  const totalBudget = state.budgetCategories.reduce((s, c) => s + limits[c.name].limit, 0);
  const totalSpent = Object.values(spentByCategory).reduce((s, v) => s + v, 0);

  const saveLimit = (name, limit) => {
    dispatch({ type: 'UPDATE_BUDGET_CATEGORY', payload: { name, limit: parseFloat(limit) || 0 } });
    setEditingLimit(null);
  };

  // Compare like with like: only spending in categories that have a limit counts against the budget.
  const spentBudgeted = state.budgetCategories.reduce((s, c) => s + (limits[c.name].limit > 0 ? spentByCategory[c.name] || 0 : 0), 0);
  const spentUnbudgeted = totalSpent - spentBudgeted;
  const left = totalBudget - spentBudgeted;
  const usedPct = totalBudget > 0 ? (spentBudgeted / totalBudget) * 100 : 0;
  // Categories with a limit or spending first, so the grid leads with what matters.
  const categories = [...state.budgetCategories].sort((a, b) => {
    const score = (c) => (limits[c.name].limit > 0 ? 2 : 0) + ((spentByCategory[c.name] || 0) > 0 ? 1 : 0);
    return score(b) - score(a);
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Budget"
        subtitle="Monthly limits per category. Spending comes from your transactions automatically."
        actions={
          <MonthStepper
            label={new Date(month + '-01T00:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
            onPrev={() => changeMonth(-1)}
            onNext={() => changeMonth(1)}
          />
        }
      />

      {/* Overall */}
      <div className="grid gap-3 grid-cols-3">
        <StatTile
          label="Spent"
          value={fmt.currency(totalSpent)}
          sub={spentUnbudgeted > 0.5 && totalBudget > 0 ? `${fmt.currency(spentUnbudgeted)} no limit` : 'this month'}
          tone="expense"
        />
        <StatTile label="Limits" value={totalBudget > 0 ? fmt.currency(totalBudget) : '—'} sub={totalBudget > 0 ? 'you’ve set' : 'none set yet'} tone="primary" />
        <StatTile
          label={left >= 0 ? 'Left' : 'Over'}
          value={totalBudget > 0 ? fmt.currency(Math.abs(left)) : '—'}
          sub={totalBudget > 0 ? `${fmt.percent(usedPct)} used` : null}
          tone={left >= 0 ? 'income' : 'destructive'}
          colorValue={totalBudget > 0}
        />
      </div>
      {totalBudget > 0 && (
        <div className="h-2.5 bg-muted rounded-full overflow-hidden -mt-2">
          <div
            className={`h-full rounded-full transition-all duration-700 ${spentBudgeted > totalBudget ? 'bg-destructive' : 'bg-primary'}`}
            style={{ width: `${Math.min(100, usedPct)}%` }}
          />
        </div>
      )}

      {/* Styles with their own layout open with a grid of category tiles (tap to jump to one). */}
      {layout !== 'classic' && (
        <div className="cat-tiles grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {categories.map((cat) => (
            <button
              key={cat.name}
              onClick={() => document.getElementById(`cat-${cat.name}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
              className="cat-tile flex flex-col items-center gap-1.5 min-w-0"
            >
              <span className="cat-tile-icon w-full aspect-square max-w-[88px] rounded-[1.6rem] flex items-center justify-center text-3xl">{cat.icon}</span>
              <span className="text-xs font-medium text-foreground truncate max-w-full">{cat.name}</span>
            </button>
          ))}
        </div>
      )}

      <LimitSuggestions suggestions={suggestions} />

      {/* Categories */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {categories.map((cat) => {
          const spent = spentByCategory[cat.name] || 0;
          const { limit, auto } = limits[cat.name];
          const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
          // Paying more than your debts' minimums + extra is good, not overspending.
          const isOver = limit > 0 && spent > limit && !auto;
          const hasSpending = spent > 0;
          const editing = editingLimit?.name === cat.name;

          return (
            <div key={cat.name} id={`cat-${cat.name}`} className={`card px-4 py-3.5 flex flex-col gap-2.5 ${isOver ? 'needs-you' : ''}`}>
              <div className="flex items-center gap-2.5">
                <span className="icon-badge w-8 h-8 rounded-full flex items-center justify-center text-base shrink-0" style={{ backgroundColor: `${cat.color}29` }}>{cat.icon}</span>
                <span className="text-sm font-semibold text-foreground flex-1 min-w-0 truncate">{cat.name}</span>
                {!editing && (
                  <span className={`font-display text-xl leading-none tabular-nums shrink-0 ${isOver ? 'text-attention' : hasSpending ? 'text-foreground' : 'text-muted-foreground'}`}>
                    {fmt.currency(spent)}
                  </span>
                )}
              </div>

              {editing ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">$</span>
                  <input
                    className="input flex-1 py-1.5 text-sm"
                    type="number"
                    min="0"
                    step="50"
                    defaultValue={editingLimit.limit}
                    autoFocus
                    aria-label={`${cat.name} monthly limit`}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveLimit(cat.name, e.target.value);
                      if (e.key === 'Escape') setEditingLimit(null);
                    }}
                    onBlur={(e) => saveLimit(cat.name, e.target.value)}
                  />
                  {suggestedFor[cat.name] && suggestedFor[cat.name].suggested !== cat.limit && (
                    <button
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => saveLimit(cat.name, suggestedFor[cat.name].suggested)}
                      className="text-xs font-semibold text-primary hover:underline whitespace-nowrap"
                      title={suggestedFor[cat.name].reason}
                    >
                      Use {fmt.currency(suggestedFor[cat.name].suggested)}
                    </button>
                  )}
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => setEditingLimit(null)} aria-label="Cancel" className="text-xs text-muted-foreground hover:text-foreground px-2">✕</button>
                </div>
              ) : (
                <>
                  <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: limit > 0 ? `${pct}%` : hasSpending ? '100%' : '0%',
                        backgroundColor: isOver ? 'rgb(var(--gold))' : cat.color,
                        opacity: !hasSpending && !limit ? 0.3 : 1,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={isOver ? 'text-attention font-semibold' : 'text-muted-foreground'}>
                      {limit > 0
                        ? isOver ? `${fmt.currency(spent - limit)} over`
                          : spent > limit ? `${fmt.currency(spent - limit)} extra paid` : `${fmt.currency(limit - spent)} left`
                        : hasSpending ? 'No limit yet' : 'Nothing spent'}
                    </span>
                    <span className="flex items-center gap-1 text-muted-foreground">
                      {limit > 0 && <span className="font-mono tabular-nums">of {fmt.currency(limit)}{auto ? ' (your debts)' : ''}</span>}
                      <button
                        onClick={() => setEditingLimit({ name: cat.name, limit: cat.limit })}
                        className="font-semibold hover:text-foreground px-2 py-1 -my-1 rounded-md hover:bg-muted transition-colors"
                        aria-label={`${limit > 0 && !auto ? 'Edit' : 'Set'} ${cat.name} limit`}
                      >
                        {limit > 0 && !auto ? 'Edit' : 'Set limit'}
                      </button>
                    </span>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

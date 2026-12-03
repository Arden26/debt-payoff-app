import { useMemo, useState } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Card, CardContent } from '../ui/card.jsx';
import { CardHead, StatTile } from '../ui/layout.jsx';
import { fmt } from '../../utils/formatters.js';
import { BREAKDOWNS } from '../../utils/splitCalc.js';
import { buildIncomePlan, INCOME_WEEKS } from '../../utils/incomePlan.js';
import { cn } from '../../lib/utils.js';

/** Dot / bar colour for each split category tone. */
export const SPLIT_DOT = {
  expense: 'bg-expense',
  income: 'bg-income',
  attention: 'bg-attention',
  primary: 'bg-primary',
  debt: 'bg-plum-400',
};

const STEADINESS = {
  steady: 'Steady pay',
  variable: 'Pay varies',
  irregular: 'Pay swings a lot',
  new: 'Still learning',
};

/** Recomputed from the person's own data whenever transactions, debts or settings change. */
function useIncomePlan(planId) {
  const { state } = useFinance();
  return useMemo(
    () => buildIncomePlan(state, { planId }),
    [state.transactions, state.debts, state.settings, planId] // eslint-disable-line react-hooks/exhaustive-deps
  );
}

function coverage(avg) {
  const entries = `${avg.entries} income entr${avg.entries === 1 ? 'y' : 'ies'}`;
  return avg.partial
    ? `Only ${avg.weeks} week${avg.weeks === 1 ? '' : 's'} logged so far · ${entries}`
    : `Last ${INCOME_WEEKS} weeks · ${entries}`;
}

function NoIncome() {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-4">
      <span className="w-2 h-2 rounded-full border border-muted-foreground/60 shrink-0" />
      <p className="text-sm text-muted-foreground">
        Log your income (Add transaction → Income) and this works out what you can afford from your last 3 months.
      </p>
    </div>
  );
}

/** One "now vs healthy limit" bar. */
function Meter({ label, now, max, ok, note }) {
  const pct = max > 0 ? Math.min(100, (now / max) * 100) : now > 0 ? 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-foreground">{label}</span>
        <span className="tabular-nums text-right">
          <span className={cn('font-semibold', ok ? 'text-foreground' : 'text-expense')}>{fmt.currency(now)}</span>
          <span className="text-muted-foreground"> of {fmt.currency(max)}</span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', ok ? 'bg-income' : 'bg-expense')} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between gap-3 text-[11px] text-muted-foreground">
        <span>{note}</span>
        <span className={cn('shrink-0', !ok && 'text-expense font-semibold')}>
          {ok ? `${fmt.currency(max - now)} under` : `${fmt.currency(now - max)} over`}
        </span>
      </div>
    </div>
  );
}

function DebtMeters({ health }) {
  return (
    <div className="space-y-4">
      <Meter
        label={health.logged ? 'You pay toward debt each month' : 'Debt payments each month'}
        now={health.payments}
        max={health.maxPayments}
        ok={health.paymentsOk}
        note={`${health.logged ? 'From your logged payments' : 'Minimums + extra'} · minimums ${fmt.currency(health.minimums)} · standard rule ${fmt.currency(health.outerPayments)}`}
      />
      <Meter
        label="Total debt owed"
        now={health.balance}
        max={health.maxBalance}
        ok={health.balanceOk}
        note={`Healthy for you · standard rule ${fmt.currency(health.outerBalance)}`}
      />
    </div>
  );
}

/** Full section for the bottom of the split calculator. */
export function IncomePlan() {
  const [planId, setPlanId] = useState(null); // null: follow the recommendation
  const p = useIncomePlan(planId);

  return (
    <section className="space-y-4" aria-labelledby="income-plan-title">
      <div className="pt-2">
        <div className="eyebrow">Based on your income</div>
        <h2 id="income-plan-title" className="font-display text-2xl tracking-tight text-foreground mt-0.5">What you can afford</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Worked out from your last 3 months of income, spending and debts. It updates as you log more.
        </p>
      </div>

      {!p.ready ? <NoIncome /> : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatTile label="Average / week" value={fmt.currency(p.avg.weekly)} sub={`${fmt.currency(p.avg.monthly)} / month`} tone="income" />
            <StatTile
              label="Plan on / week"
              value={fmt.currency(p.planWeekly)}
              sub={STEADINESS[p.steadiness.label]}
              tone={p.steadiness.label === 'steady' ? 'income' : 'attention'}
              colorValue
            />
            <StatTile label="Plan on / month" value={fmt.currency(p.planMonthly)} sub={p.avg.partial ? `${p.avg.weeks} wk of data` : '13 wk of data'} tone="muted" />
          </div>
          <p className={cn('text-xs', p.avg.partial ? 'text-attention' : 'text-muted-foreground')}>
            {coverage(p.avg)}{p.avg.partial && '. It gets more accurate as you log more weeks.'}
          </p>

          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <Card>
              <CardContent className="pt-5 space-y-4">
                <CardHead eyebrow="Spend, save, pay" title="Your budget" />
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Budget breakdown">
                  {BREAKDOWNS.map((b) => {
                    const active = b.id === p.plan.id;
                    return (
                      <button
                        key={b.id}
                        role="radio"
                        aria-checked={active}
                        onClick={() => setPlanId(b.id === p.recommendedId ? null : b.id)}
                        className={cn(
                          'px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors',
                          active ? 'border-primary/50 bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {b.label}
                        {b.id === p.recommendedId && <span className="ml-1 text-income">★</span>}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground -mt-2">★ Recommended for you</p>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[10.5px] font-mono uppercase tracking-wider text-muted-foreground">
                      <th className="text-left font-medium pb-2">Category</th>
                      <th className="text-right font-medium pb-2">Week</th>
                      <th className="text-right font-medium pb-2 pl-3">Month</th>
                      {p.hasSpending && <th className="text-right font-medium pb-2 pl-3">You spend</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {p.month.parts.map((part, i) => {
                      const spent = p.spend[part.id] ?? 0;
                      const over = spent > part.amount + 0.5 && part.id !== 'savings' && part.id !== 'debt';
                      return (
                        <tr key={part.id} className={cn(part.percent === 0 && !part.required && 'text-muted-foreground')}>
                          <td className="py-1.5">
                            <span className="flex items-center gap-2 min-w-0">
                              <span className={cn('w-2 h-2 rounded-full shrink-0', SPLIT_DOT[part.tone])} />
                              <span className="truncate">{part.label}</span>
                              <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                                {part.required > 0 ? `min + ${part.percent}%` : `${part.percent}%`}
                              </span>
                            </span>
                          </td>
                          <td className="py-1.5 text-right tabular-nums">{fmt.currency(p.week.parts[i].amount)}</td>
                          <td className="py-1.5 pl-3 text-right tabular-nums font-semibold">{fmt.currency(part.amount)}</td>
                          {p.hasSpending && (
                            <td className={cn('py-1.5 pl-3 text-right tabular-nums', over ? 'text-expense' : 'text-muted-foreground')}>
                              {fmt.currency(spent)}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    <tr className="text-muted-foreground border-t border-border">
                      <td className="pt-2.5">Not split <span className="text-xs">(under $5)</span></td>
                      <td className="pt-2.5 text-right tabular-nums">{fmt.currencyExact(p.week.leftover)}</td>
                      <td className="pt-2.5 pl-3 text-right tabular-nums">{fmt.currencyExact(p.month.leftover)}</td>
                      {p.hasSpending && <td />}
                    </tr>
                  </tbody>
                </table>
                <p className="text-[11px] text-muted-foreground">
                  {p.month.required > 0 && <>Debt minimums ({fmt.currency(p.paid.minimums)} a month) come off the top because they’re due either way; the rest is split by the percentages. </>}
                  Every row is a whole $5, so a few dollars stay unsplit.
                  {p.hasSpending && ' “You spend” is your monthly average over the same weeks. Red means it’s above the plan.'}
                </p>
                {p.month.short > 0 && (
                  <p className="text-xs text-expense">Your debt minimums are {fmt.currency(p.month.short)} a month more than this plans on.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-5 space-y-4">
                <CardHead eyebrow="For your income" title="Healthy debt" />
                <DebtMeters health={p.health} />
                {!p.health.hasDebts && <p className="text-xs text-muted-foreground">No debts in the app right now.</p>}
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Your limit starts from the 20/10 rule (payments up to 10% of take-home pay, total owed up to 20% of a year’s),
                  then comes down if your pay swings or your bills leave less room. A guide, not financial advice.
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="pt-5 space-y-3">
              <CardHead eyebrow="How it’s worked out" title="Why these numbers" />
              <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-5 marker:text-muted-foreground/50">
                {p.why.map((line) => <li key={line}>{line}</li>)}
              </ul>
            </CardContent>
          </Card>
        </>
      )}
    </section>
  );
}

/**
 * Compact card for the dashboard and debt page: income, suggested plan and healthy debt.
 * `hideWhenEmpty` leaves it out until some income is logged.
 */
export function DebtHealthCard({ onOpen, hideWhenEmpty = false, className }) {
  const p = useIncomePlan(null);
  if (!p.ready && hideWhenEmpty) return null;
  const open = onOpen ?? (() => { window.location.hash = '/split'; });

  return (
    <Card className={className}>
      <CardContent className="pt-5 space-y-4">
        <CardHead eyebrow="Based on your income" title="Healthy debt" action="Details" onAction={open} />
        {!p.ready ? <NoIncome /> : (
          <>
            <div className="text-sm text-muted-foreground">
              You bring in about{' '}
              <span className="font-semibold text-foreground tabular-nums">{fmt.currency(p.avg.weekly)}</span> a week.
              Suggested plan: <span className="font-semibold text-foreground">{p.plan.label}</span>.
              <span className={cn('block text-[11px] mt-0.5', p.avg.partial && 'text-attention')}>
                {STEADINESS[p.steadiness.label]} · {coverage(p.avg)}
              </span>
            </div>
            <DebtMeters health={p.health} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

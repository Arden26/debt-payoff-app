import { useMemo, useRef } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Card, CardContent } from '../ui/card.jsx';
import { CardHead, PageHeader, StatTile } from '../ui/layout.jsx';
import { fmt } from '../../utils/formatters.js';
import { choosePlan } from '../../utils/splitCalc.js';
import { buildIncomePlan, INCOME_WEEKS } from '../../utils/incomePlan.js';
import { CoachCard } from '../AI/CoachCard.jsx';
import { generatePersonalizedPlan, planOverride } from '../../utils/smartStrategy.js';
import { simulatePayoff, formatMonths } from '../../utils/debtCalc.js';
import { debtBudget } from '../../utils/insights.js';
import { TREAT_MAX } from '../../utils/flexPlan.js';
import { cn } from '../../lib/utils.js';
import { MoneyAhead } from '../Freedom/MoneyAhead.jsx';
import { useFreedom } from '../Freedom/useFreedom.js';
import { PlannedSummary } from '../Planned/PlannedView.jsx';
import { JumpNav } from '../ux/JumpNav.jsx';
import { Collapsible } from '../ux/Collapsible.jsx';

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
  irregular: 'Pay changes a lot',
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
        <span className="tabular-nums text-right whitespace-nowrap">
          <span className={cn('font-semibold', ok ? 'text-foreground' : 'text-expense')}>{fmt.currency(now)}</span>
          <span className="text-muted-foreground"> / {fmt.currency(max)}</span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', ok ? 'bg-income' : 'bg-expense')} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between gap-3 text-xs text-muted-foreground">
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
        label={health.logged ? 'You pay each month' : 'Your payments each month'}
        now={health.payments}
        max={health.maxPayments}
        ok={health.paymentsOk}
        note={`${health.logged ? 'Average of what you logged' : 'Minimums + extra'} · healthy limit ${fmt.currency(health.maxPayments)}`}
      />
      <Meter
        label="You owe in total"
        now={health.balance}
        max={health.maxBalance}
        ok={health.balanceOk}
        note={`Healthy limit ${fmt.currency(health.maxBalance)}`}
      />
    </div>
  );
}

/** "Your month": average income, where it went, and what's left. */
function MonthOverview({ o }) {
  const rows = [
    { label: 'Bills', sub: 'rent, utilities, transport, subscriptions…', amount: o.bills, tone: 'expense' },
    { label: 'Day-to-day', sub: 'food and everything else', amount: o.everyday, tone: 'primary' },
    { label: 'Shopping & fun', sub: 'shopping, entertainment, personal', amount: o.shopping, tone: 'attention' },
    { label: 'Debt payments', sub: o.debtLogged ? 'what you logged' : 'minimums + extra (nothing logged yet)', amount: o.debt, tone: 'debt' },
    { label: 'Savings', sub: 'added to goals', amount: o.savings, tone: 'income' },
  ].filter((r) => r.amount > 0.5 || r.label === 'Debt payments');
  const short = o.left < 0;
  return (
    <Collapsible eyebrow="What actually happened · monthly average" title="Your month" tone={short ? 'bad' : undefined}
      value={`${fmt.currency(Math.abs(o.left))} ${short ? 'short' : 'left'} each month`}>
      <div className="space-y-4">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-foreground font-semibold">Income</span>
          <span className="font-semibold tabular-nums text-income">{fmt.currency(o.income)}</span>
        </div>
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={r.label} className="flex items-baseline gap-2 text-sm">
              <span className={cn('w-2 h-2 rounded-full shrink-0 self-center', SPLIT_DOT[r.tone])} />
              <span className="min-w-0">
                <span className="text-foreground">{r.label}</span>
                <span className="block text-xs text-muted-foreground">{r.sub}</span>
              </span>
              <span className="ml-auto tabular-nums text-foreground whitespace-nowrap">− {fmt.currency(r.amount)}</span>
            </li>
          ))}
        </ul>
        <div className={cn('flex items-baseline justify-between gap-3 pt-3 border-t border-border text-sm font-semibold', short ? 'text-expense' : 'text-income')}>
          <span>{short ? 'Short each month' : 'Left each month'}</span>
          <span className="tabular-nums">{short ? '− ' : ''}{fmt.currency(Math.abs(o.left))}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {short
            ? 'You’ve been spending more than you bring in. The gap usually comes from savings, credit or money you had before.'
            : 'This is what’s free after everything above. The suggestions below say where it would help most.'}
        </p>
      </div>
    </Collapsible>
  );
}

/** Spare money: where it should go. Short: which costs to cut first, and what that does for debt. */
function NextSteps({ p }) {
  const { state } = useFinance();
  const o = p.overview;

  const advice = useMemo(() => {
    const plan = generatePersonalizedPlan(state, planOverride(p));
    // Each cut sent to debt instead: how much sooner and how much interest it saves.
    const debts = (state.debts || []).filter((d) => parseFloat(d.balance) > 0);
    const budget = Math.max(o.debt, debtBudget(state.settings, debts));
    const base = debts.length && budget > 0 ? simulatePayoff(debts, budget, state.settings.debtStrategy) : null;
    const cuts = (plan?.cuts || []).map((c) => {
      if (!base || c.cutAmount <= 0) return c;
      const better = simulatePayoff(debts, budget + c.cutAmount, state.settings.debtStrategy);
      return better ? {
        ...c,
        monthsSaved: Math.max(0, base.payoffMonths - better.payoffMonths),
        interestSaved: Math.max(0, Math.round(base.totalInterest - better.totalInterest)),
      } : c;
    });
    return { plan, cuts };
  }, [state, p, o]);

  const { plan, cuts } = advice;
  if (!plan) return null;
  const totalCut = cuts.reduce((s, c) => s + c.cutAmount, 0);

  return (
    <Card>
      <CardContent className="pt-5 space-y-4">
        <CardHead eyebrow="What to do next" title={o.left < 0 ? 'Close the gap, then pay debt faster' : 'Where your spare money should go'} />

        {plan.allocations.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              You have about <b className="text-foreground">{fmt.currency(plan.disposable)}</b> a month spare. In this order:
            </p>
            <ol className="space-y-2">
              {plan.allocations.map((a, i) => (
                <li key={`${a.type}-${a.id}`} className="flex items-start gap-3 rounded-xl border border-border px-3 py-2.5">
                  <span className="w-5 h-5 rounded-full bg-muted text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground truncate">
                        {a.type === 'debt' ? `Extra on ${a.name}` : `Save for ${a.name}`}
                      </span>
                      <span className="text-sm font-semibold tabular-nums whitespace-nowrap">{fmt.currency(a.amount)}/mo</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {a.reason}
                      {a.monthsToPayoff ? ` Paid off in about ${formatMonths(a.monthsToPayoff)}.` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            {plan.leftover > 20 && (
              <p className="text-xs text-muted-foreground">{fmt.currency(plan.leftover)} a month is still free after that: an emergency fund is a good home for it.</p>
            )}
          </div>
        )}

        {plan.allocations.length === 0 && plan.disposable > 0 && (
          <p className="text-sm text-muted-foreground">
            You have about {fmt.currency(plan.disposable)} a month spare. Add a debt or a savings goal and this suggests where to put it.
          </p>
        )}

        {cuts.length > 0 && (
          <div className="space-y-2">
            <div className="eyebrow">{o.left < 0 ? 'Cut these first' : 'To pay debt faster, cut these'}</div>
            <ul className="divide-y divide-border">
              {cuts.map((c) => (
                <li key={c.category} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm text-foreground">{c.category}</div>
                    <div className="text-xs text-muted-foreground">
                      You spend {fmt.currency(c.currentAvg)} a month. Spend {fmt.currency(c.currentAvg - c.cutAmount)} instead.
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold tabular-nums">−{fmt.currency(c.cutAmount)}/mo</div>
                    {c.monthsSaved > 0 && (
                      <div className="text-xs text-income">debt-free {formatMonths(c.monthsSaved)} sooner</div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Together that’s {fmt.currency(totalCut)} a month.
              {o.left < 0
                ? ` It closes ${totalCut >= -o.left ? 'the whole' : `${Math.round((totalCut / -o.left) * 100)}% of the`} ${fmt.currency(-o.left)} gap.`
                : ' Add it to your extra debt payment on Debt payoff to see the new payoff date.'}
            </p>
          </div>
        )}

        {plan.timeline.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="eyebrow">If you follow this</div>
            {plan.timeline.map((e) => (
              <div key={e.label} className="flex items-center gap-2.5 text-xs">
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', e.type === 'debt' ? 'bg-plum-400' : 'bg-income')} />
                <span className="flex-1 text-foreground">{e.label}</span>
                <span className="text-muted-foreground">{e.date}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** When you can spend a bit more, and where you are with it (utils/flexPlan.js → goodWeek). */
function SpendMore({ avg }) {
  const { safe } = useFreedom();
  const t = safe?.treat;
  if (!t) return null;
  const now = t.amount > 0
    ? `Good week: you have an extra ${fmt.currency(t.amount)} to spend.`
    : t.needs === 'bills'
      ? `Good week! ${fmt.currency(t.would)} extra is yours once you have enough for the bills due in the next 10 days.`
      : `The last 7 days brought in ${fmt.currency(t.earned)}. Go over your usual ${fmt.currency(avg.weekly)} and a fifth of the extra is yours, up to ${fmt.currency(TREAT_MAX)}.`;
  return (
    <div className="rounded-xl border border-border px-3 py-2.5 text-sm space-y-1">
      <p className="font-semibold">Spend a bit more</p>
      <p className="text-muted-foreground">{now}</p>
      <p className="text-muted-foreground">
        {t.carried > 0
          ? `You also kept ${fmt.currency(t.carried)} from last pay period, so it’s added to this one.`
          : `Spend less than your limit and what’s left, up to ${fmt.currency(TREAT_MAX)}, moves into your next pay period.`}
      </p>
    </div>
  );
}

/** Suggested budget per week and per month, next to actual spending. */
function BudgetTable({ p, setPlanId }) {
  const chosenByYou = p.plan.id !== p.recommendedId;
  const flex = p.plan.flexible ? p.plan : null;
  return (
    <Collapsible eyebrow="What to aim for" title="Suggested budget" value={chosenByYou ? `Your plan: ${p.plan.label}` : `${p.plan.label} suggested`}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground -mt-1">
          {flex
            ? `Built from your own bills and updated each time you log income. ${flex.reasons[0]}`
            : chosenByYou
            ? `You picked ${p.plan.label}. The split calculator and suggested budget limits use it too. ${p.recommendedReason}`
            : `${p.recommendedReason} The split calculator and suggested budget limits use this plan too.`}
        </p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Budget breakdown">
          {p.plans.map((b) => {
            const active = b.id === p.plan.id;
            return (
              <button
                key={b.id}
                role="radio"
                aria-checked={active}
                onClick={() => setPlanId(b.id)}
                className={cn(
                  'px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors',
                  active ? 'border-primary/50 bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
                )}
              >
                {b.label}
                {b.id === p.recommendedId && <span className="ml-1 text-income">★ suggested</span>}
              </button>
            );
          })}
        </div>

        <table className="w-full text-sm max-[359px]:text-xs">
          <thead>
            <tr className="text-[10.5px] font-mono uppercase tracking-wider text-muted-foreground align-bottom">
              <th className="text-left font-medium pb-2">Category</th>
              <th className="text-right font-medium pb-2 whitespace-nowrap">Plan/wk</th>
              <th className="text-right font-medium pb-2 pl-3 whitespace-nowrap">Plan/mo</th>
              {p.hasSpending && <th className="text-right font-medium pb-2 pl-3 whitespace-nowrap">Spent/mo</th>}
            </tr>
          </thead>
          <tbody>
            {p.month.parts.map((part, i) => {
              const spent = part.id === 'debt' ? p.overview.debt : p.spend[part.id] ?? 0;
              const over = spent > part.amount + 0.5 && part.id !== 'savings' && part.id !== 'debt';
              return (
                <tr key={part.id} className={cn(part.percent === 0 && !part.required && 'text-muted-foreground')}>
                  <td className="py-1.5">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={cn('w-2 h-2 rounded-full shrink-0', SPLIT_DOT[part.tone])} />
                      <span className="min-w-0">
                        <span className="block [overflow-wrap:anywhere]">{part.label}</span>
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {flex ? flex.notes[part.id] : part.required > 0
                            ? `minimums${part.percent ? ` + ${part.percent}% extra` : ''}`
                            : `${part.percent}% of what’s left`}
                        </span>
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
          </tbody>
        </table>
        {flex && flex.uncovered.length > 0 && (
          <ul className="text-xs text-attention space-y-1">
            {flex.uncovered.map((u) => <li key={u.id}>{u.text}</li>)}
          </ul>
        )}
        {flex && <SpendMore avg={p.avg} />}
        <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
          <li>The plan shares out {fmt.currency(p.planMonthly)} a month ({fmt.currency(p.planWeekly)} a week), the income it plans on.</li>
          {p.month.required > 0 && !flex && <li>Your debt minimums ({fmt.currency(p.paid.minimums)} a month) are set aside first because they’re due either way. The percentages split what’s left.</li>}
          <li>Each amount is rounded down to $5, so up to a few dollars ({fmt.currency(p.month.leftover)} this month) isn’t assigned.</li>
          {p.hasSpending && <li>“Spent/mo” is your monthly average over the same weeks. Red means above the plan.</li>}
        </ul>
        {p.month.short > 0 && (
          <p className="text-xs text-expense">Your debt minimums are {fmt.currency(p.month.short)} a month more than this plans on.</p>
        )}
      </div>
    </Collapsible>
  );
}

/**
 * Your plan: the one page for what you earn, where it goes, a budget split, healthy debt, what to
 * do with spare money and the AI coach. Everything on it comes from one calculation
 * (buildIncomePlan), so no two numbers here can disagree.
 */
export function PlanView() {
  // One plan for the whole app, saved with your settings (see chosenPlanId in utils/splitCalc.js).
  const { state, dispatch } = useFinance();
  const p = useIncomePlan();
  const setPlanId = (id) => dispatch({ type: 'UPDATE_SETTINGS', payload: choosePlan(state.settings, id, p.recommendedId) });

  const root = useRef(null);
  return (
    <div className="space-y-6" ref={root}>
      <PageHeader
        title="Your plan"
        subtitle="What you can afford, healthy debt and what to do next, worked out from the income, spending and debt payments you’ve logged in the last 13 weeks. It updates as you log more."
      />

      <JumpNav rootRef={root} deps={[p.ready]} />

      {/* Between now and payday: safe to spend today, the cash-flow forecast, the starter fund. */}
      <MoneyAhead />

      {/* Things coming up: a windshield, the dentist (utils/freedom.js → plannedExpenses). */}
      <div data-jump="Planned"><PlannedSummary onOpen={() => { window.location.hash = '/planned'; }} /></div>

      {!p.ready ? <><NoIncome /><CoachCard /></> : (
        <>
          <div className="space-y-2" data-jump="Income">
            <div className="grid grid-cols-2 gap-3">
              <StatTile label="You earn (average)" value={`${fmt.currency(p.avg.weekly)}/wk`} sub={`${fmt.currency(p.avg.monthly)} a month on average`} tone="income" />
              <StatTile
                label="Plan on"
                value={`${fmt.currency(p.planWeekly)}/wk`}
                sub={`${fmt.currency(p.planMonthly)} a month`}
                tone={p.steadiness.label === 'steady' ? 'income' : 'attention'}
                colorValue
              />
            </div>
            <p className="text-xs text-muted-foreground"><b className="text-foreground font-semibold">{STEADINESS[p.steadiness.label]}.</b> {p.planOnText}</p>
            <p className={cn('text-xs', p.avg.partial ? 'text-attention' : 'text-muted-foreground')}>
              {coverage(p.avg)}{p.avg.partial && '. It gets more accurate as you log more weeks.'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 items-start">
            <div data-jump="Month" className="contents"><MonthOverview o={p.overview} /></div>
            <div data-jump="Budget" className="contents"><BudgetTable p={p} setPlanId={setPlanId} /></div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 items-start">
            <Card data-jump="Debt">
              <CardContent className="pt-5 space-y-4">
                <CardHead eyebrow="For your income" title="Healthy debt" />
                <DebtMeters health={p.health} />
                {!p.health.hasDebts && <p className="text-xs text-muted-foreground">No debts in the app right now.</p>}
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Healthy means payments of up to 10% of the income this plans on, and owing no more than you could clear in
                  2 years at that rate. The common 20/10 rule on your full average allows {fmt.currency(p.health.outerPayments)} a month
                  and {fmt.currency(p.health.outerBalance)} in total. A guide, not financial advice.
                </p>
              </CardContent>
            </Card>
            <div data-jump="Next steps" className="contents"><NextSteps p={p} /></div>
          </div>

          <div data-jump="AI coach" className="contents"><CoachCard /></div>

          <Collapsible eyebrow="How it’s worked out" title="Why these numbers">
            <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-5 marker:text-muted-foreground/50">
              {p.why.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </Collapsible>
        </>
      )}
    </div>
  );
}

/** The old name of the Plan page. */
export const AffordView = PlanView;

/**
 * Compact card for the dashboard: income, suggested plan and healthy debt.
 * `hideWhenEmpty` leaves it out until some income is logged.
 */
export function DebtHealthCard({ onOpen, hideWhenEmpty = false, className }) {
  const p = useIncomePlan(null);
  if (!p.ready && hideWhenEmpty) return null;
  const open = onOpen ?? (() => { window.location.hash = '/plan'; });

  return (
    <Card className={className}>
      <CardContent className="pt-5 space-y-4">
        <CardHead eyebrow="Based on your income" title="Healthy debt" action="Your plan" onAction={open} />
        {!p.ready ? <NoIncome /> : (
          <>
            <div className="text-sm text-muted-foreground">
              You earn about{' '}
              <span className="font-semibold text-foreground tabular-nums">{fmt.currency(p.avg.weekly)}</span> a week
              ({fmt.currency(p.avg.monthly)} a month).
              {p.overview.left < 0
                ? <> You’ve been spending <span className="font-semibold text-expense">{fmt.currency(-p.overview.left)}</span> a month more than that.</>
                : <> About <span className="font-semibold text-foreground">{fmt.currency(p.overview.left)}</span> a month is left after spending and debt.</>}
              <span className={cn('block text-xs mt-0.5', p.avg.partial && 'text-attention')}>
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

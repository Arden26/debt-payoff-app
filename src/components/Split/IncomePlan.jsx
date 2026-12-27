import { useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Card, CardContent } from '../ui/card.jsx';
import { CardHead, PageHeader, StatTile } from '../ui/layout.jsx';
import { fmt } from '../../utils/formatters.js';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { choosePlan } from '../../utils/splitCalc.js';
import { buildIncomePlan, INCOME_WEEKS } from '../../utils/incomePlan.js';
import { CoachCard } from '../AI/CoachCard.jsx';
import { generatePersonalizedPlan, planOverride } from '../../utils/smartStrategy.js';
import { simulatePayoff, formatMonths } from '../../utils/debtCalc.js';
import { debtBudget } from '../../utils/insights.js';
import { TREAT_MAX } from '../../utils/flexPlan.js';
import { cn } from '../../lib/utils.js';
import { SafeToSpendCard, ForecastCard, StarterFundCard } from '../Freedom/MoneyAhead.jsx';
import { useFreedom } from '../Freedom/useFreedom.js';
import { PlannedSummary } from '../Planned/PlannedView.jsx';
import { SectionTabs } from '../ux/SectionTabs.jsx';
import { Why } from '../ux/Why.jsx';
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
function Meter({ label, now, max, ok }) {
  const pct = max > 0 ? Math.min(100, (now / max) * 100) : now > 0 ? 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-foreground">{label}</span>
        <span className="tabular-nums text-right whitespace-nowrap">
          <span className={cn('font-semibold', ok ? 'text-foreground' : 'text-expense')}>{fmt.currency(now)}</span>
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', ok ? 'bg-income' : 'bg-expense')} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between gap-3 text-xs text-muted-foreground">
        <span>Healthy limit {fmt.currency(max)}</span>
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
        label="You pay each month"
        now={health.payments}
        max={health.maxPayments}
        ok={health.paymentsOk}
      />
      <Meter
        label="You owe in total"
        now={health.balance}
        max={health.maxBalance}
        ok={health.balanceOk}
      />
    </div>
  );
}

/** "Your month": average income, where it went, and what's left. */
function MonthOverview({ o }) {
  const rows = [
    { label: 'Bills', amount: o.bills, tone: 'expense' },
    { label: 'Day-to-day', amount: o.everyday, tone: 'primary' },
    { label: 'Shopping & fun', amount: o.shopping, tone: 'attention' },
    { label: 'Debt payments', amount: o.debt, tone: 'debt' },
    { label: 'Savings', amount: o.savings, tone: 'income' },
  ].filter((r) => r.amount > 0.5 || r.label === 'Debt payments');
  const short = o.left < 0;
  const most = Math.max(o.income, ...rows.map((r) => r.amount), 1);
  return (
    <Card>
      <CardContent className="pt-5 space-y-4">
        <CardHead title="Your month" />
        <p className={cn('font-display text-3xl leading-none tabular-nums', short ? 'text-expense' : 'text-income')}>
          {fmt.currency(Math.abs(o.left))} <span className="text-base">{short ? 'short' : 'left'}</span>
        </p>
        <ul className="space-y-3" aria-label="Average month">
          {[{ label: 'Income', amount: o.income, tone: 'income' }, ...rows].map((r) => (
            <li key={r.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className={cn(r.label === 'Income' && 'font-semibold')}>{r.label}</span>
                <span className="tabular-nums font-semibold">{fmt.currency(r.amount)}</span>
              </div>
              <div className="h-2 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                <div className={cn('h-full rounded-full', SPLIT_DOT[r.tone])} style={{ width: `${Math.max(r.amount > 0 ? 2 : 0, Math.min(100, (r.amount / most) * 100))}%` }} />
              </div>
            </li>
          ))}
        </ul>
        <Why label="What’s in these">
          <p>A usual month, averaged from what you’ve logged. Bills are rent, utilities, transport and subscriptions. Day-to-day is food and everything else.{o.debtLogged ? '' : ' Nothing is logged for debt yet, so that’s your minimums plus extra.'}</p>
          {short && <p>You’ve been spending more than you bring in. The gap usually comes from savings, credit or money you had before.</p>}
        </Why>
      </CardContent>
    </Card>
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
        <CardHead title={o.left < 0 ? 'Close the gap' : 'Your spare money'} />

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
            {o.left < 0 ? (
              <div className="space-y-1.5">
                <p className="text-sm"><b className="tabular-nums">{fmt.currency(totalCut)}</b> of the <b className="tabular-nums">{fmt.currency(-o.left)}</b> gap</p>
                <div className="h-2.5 rounded-full bg-muted overflow-hidden" role="img" aria-label={`These cuts close ${Math.min(100, Math.round((totalCut / -o.left) * 100))}% of the gap`}>
                  <div className="h-full rounded-full bg-income" style={{ width: `${Math.max(2, Math.min(100, (totalCut / -o.left) * 100))}%` }} />
                </div>
              </div>
            ) : <div className="eyebrow">Cut these to pay debt faster</div>}
            <ul className="divide-y divide-border">
              {cuts.map((c) => (
                <li key={c.category} className="flex items-center gap-3 py-2.5">
                  <span className="w-9 h-9 rounded-full bg-muted grid place-items-center text-base shrink-0" aria-hidden="true">{getCategoryConfig(c.category, 'expense').icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-foreground truncate">{c.category}</div>
                    <div className="text-xs text-muted-foreground tabular-nums">{fmt.currency(c.currentAvg)} → {fmt.currency(c.currentAvg - c.cutAmount)} a month</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold tabular-nums">−{fmt.currency(c.cutAmount)}</div>
                    {c.monthsSaved > 0 && <div className="text-xs text-income">{formatMonths(c.monthsSaved)} sooner</div>}
                  </div>
                </li>
              ))}
            </ul>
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
    <Collapsible title="Suggested budget" value={chosenByYou ? `Your plan: ${p.plan.label}` : `${p.plan.label} suggested`}>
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
        <Why><ul className="space-y-1 list-disc pl-4">
          <li>The plan shares out {fmt.currency(p.planMonthly)} a month ({fmt.currency(p.planWeekly)} a week), the income it plans on.</li>
          {p.month.required > 0 && !flex && <li>Your debt minimums ({fmt.currency(p.paid.minimums)} a month) are set aside first because they’re due either way. The percentages split what’s left.</li>}
          <li>Each amount is rounded down to $5, so up to a few dollars ({fmt.currency(p.month.leftover)} this month) isn’t assigned.</li>
          {p.hasSpending && <li>“Spent/mo” is your monthly average over the same weeks. Red means above the plan.</li>}
        </ul></Why>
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

  return (
    <div className="space-y-5">
      <PageHeader title="Your plan" />

      <SectionTabs page="plan" label="Plan sections" sections={[
        { id: 'payday', label: 'Until payday', content: (
          <div className="grid gap-4 md:gap-5 md:grid-cols-2 items-start">
            <SafeToSpendCard />
            <div className="grid gap-4 md:gap-5 min-w-0">
              <ForecastCard />
              {/* Things coming up: a windshield, the dentist (utils/freedom.js → plannedExpenses). */}
              <PlannedSummary onOpen={() => { window.location.hash = '/planned'; }} />
              <StarterFundCard />
            </div>
          </div>
        ) },
        { id: 'month', label: 'Your month', content: !p.ready ? <NoIncome /> : (
          <div className="grid gap-4 md:gap-5 lg:grid-cols-2 items-start">
            <MonthOverview o={p.overview} />
            <div className="grid gap-4 md:gap-5 min-w-0">
              <div className="grid grid-cols-2 gap-3">
                <StatTile label="You earn" value={`${fmt.currency(p.avg.weekly)}/wk`} sub={`${fmt.currency(p.avg.monthly)} a month`} tone="income" />
                <StatTile
                  label="Plan on"
                  value={`${fmt.currency(p.planWeekly)}/wk`}
                  sub={STEADINESS[p.steadiness.label]}
                  tone={p.steadiness.label === 'steady' ? 'income' : 'attention'}
                  colorValue
                />
              </div>
              {p.avg.partial && <p className="text-xs text-attention">{coverage(p.avg)}. It gets more accurate as you log more weeks.</p>}
              <BudgetTable p={p} setPlanId={setPlanId} />
              <Why label="Why these numbers">
                <ul className="space-y-1.5 list-disc pl-4">
                  <li>{p.planOnText}</li>
                  {p.why.map((line) => <li key={line}>{line}</li>)}
                </ul>
              </Why>
            </div>
          </div>
        ) },
        { id: 'next', label: 'Next steps', content: !p.ready ? <><NoIncome /><CoachCard /></> : (
          <div className="grid gap-4 md:gap-5 lg:grid-cols-2 items-start">
            <NextSteps p={p} />
            <div className="grid gap-4 md:gap-5 min-w-0">
              <CoachCard />
              <Card>
                <CardContent className="pt-5 space-y-4">
                  <CardHead title="Healthy debt" />
                  <DebtMeters health={p.health} />
                  {!p.health.hasDebts && <p className="text-xs text-muted-foreground">No debts in the app right now.</p>}
                  <Why label="What’s healthy?">
                    <p>
                      Payments of up to 10% of the income this plans on, and owing no more than you could clear in 2 years at
                      that rate. The common 20/10 rule on your full average allows {fmt.currency(p.health.outerPayments)} a month
                      and {fmt.currency(p.health.outerBalance)} in total. A guide, not financial advice.
                    </p>
                  </Why>
                </CardContent>
              </Card>
            </div>
          </div>
        ) },
      ]} />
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

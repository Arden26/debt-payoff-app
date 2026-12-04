import { useMemo, useRef, useEffect } from 'react';
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from 'chart.js';
import { Plus, ArrowRight, ChevronRight } from 'lucide-react';
import { useFinance, useSelectors } from '../../context/FinanceContext.jsx';
import { fmt, monthISO, addDays, toISODate } from '../../utils/formatters.js';
import { findSameMoney } from '../../utils/incomeSource.js';
import { isDebtPayment, DEBT_CATEGORY, effectiveBudgetLimit } from '../../utils/debtLink.js';
import { findCategoryFixes } from '../../utils/categorySuggest.js';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { Card, CardContent } from '../ui/card.jsx';
import { Button } from '../ui/button.jsx';
import { Badge } from '../ui/badge.jsx';
import { cn } from '../../lib/utils.js';
import { StatTile, CardHead } from '../ui/layout.jsx';
import { DebtHealthCard } from '../Split/IncomePlan.jsx';
import { useTheme } from '../../hooks/useTheme.js';
import { chartTheme, withAlpha } from '../../lib/chartTheme.js';
import { getUpcomingReminders, REMINDER_KIND_ICON } from '../../utils/reminders.js';
import { CoachCard } from '../AI/CoachCard.jsx';
import { DesignHero } from './DesignHero.jsx';
import { ProgressRing } from '../ui/ring.jsx';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

// Anything due within this many days is "waiting on you"; the rest is "up next".
const NEEDS_YOU_DAYS = 3;

export function Dashboard({ onNavigate, onQuickAdd }) {
  const { state } = useFinance();
  const { getMonthIncome, getMonthExpenses, getMonthTransactions, totalSaved, totalDebt } = useSelectors();
  const { layout } = useTheme();
  // Styles with their own layout show savings goals as rings (Sky keeps bars, like a bank app).
  const goalRings = layout !== 'classic' && layout !== 'sky';

  const today = new Date();
  const thisMonth = monthISO(today);
  const monthIncome = getMonthIncome(thisMonth);
  const monthExpenses = getMonthExpenses(thisMonth);
  const netWorth = totalSaved - totalDebt;
  const savingsRate = monthIncome > 0 ? ((monthIncome - monthExpenses) / monthIncome) * 100 : 0;
  const monthNet = monthIncome - monthExpenses;

  // Bills, subscriptions, debt due days and savings deadlines — the same list the
  // reminder notifications use, so this always matches what you'd be notified about.
  const upcoming = useMemo(() => getUpcomingReminders(state, { withinDays: 14 }), [state]);
  // Only recent ones here (last 30 days); Activity → To review shows the full year.
  const categoryFixes = useMemo(
    () => findCategoryFixes(state.transactions, { debts: state.debts, since: addDays(toISODate(new Date()), -30) }),
    [state.transactions, state.debts]
  );

  // Bank deposits that might be cash already logged (Main income: Both), left out until checked.
  const sameMoney = useMemo(() => findSameMoney(state.transactions, state.settings), [state.transactions, state.settings]);

  const recent = [...state.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  // Spending by category this month, with each category's budget limit (if set)
  // so over-budget categories can be flagged.
  const spendingByCategory = useMemo(() => {
    const txs = getMonthTransactions(thisMonth).filter(t => t.type === 'expense');
    const map = {};
    // Same rules as the Budget page: linked debt payments are debt payments, and Debt Payment's
    // limit follows your debts (paying more than that is good, not overspending).
    txs.forEach((t) => { const c = isDebtPayment(t) ? DEBT_CATEGORY : t.category; map[c] = (map[c] || 0) + t.amount; });
    const limitByName = Object.fromEntries(state.budgetCategories.map((c) => [c.name, effectiveBudgetLimit(c, state)]));
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([category, amount]) => {
        const { limit = 0, auto = false } = limitByName[category] || {};
        return { category, amount, limit, isOver: limit > 0 && amount > limit && !auto };
      });
  }, [getMonthTransactions, thisMonth, state]);

  // "Needs you": anything due in the next few days (or overdue), plus over-budget categories.
  const needsYou = [
    ...upcoming.filter(r => r.days <= NEEDS_YOU_DAYS).map(r => ({
      key: r.id,
      title: `${REMINDER_KIND_ICON[r.kind] ?? ''} ${r.name}`.trim(),
      detail: r.amount != null ? fmt.currency(r.amount) : null,
      badge: r.days < 0 ? 'Overdue' : r.days === 0 ? 'Due today' : r.days === 1 ? 'Tomorrow' : `In ${r.days} days`,
      go: r.kind === 'debt' || r.kind === 'promo' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions',
    })),
    ...((state.bankInbox?.length || 0) > 0 ? [{
      key: 'bank-deposits',
      title: '🏦 Bank deposits to check',
      detail: `${state.bankInbox.length} deposit${state.bankInbox.length !== 1 ? 's' : ''} waiting: income or not?`,
      badge: 'To review',
      go: 'transactions',
      review: true,
    }] : []),
    ...(sameMoney.length > 0 ? [{
      key: 'same-money',
      title: '💵 Cash you deposited?',
      detail: `${sameMoney.length} bank deposit${sameMoney.length !== 1 ? 's' : ''} might be cash you already logged`,
      badge: 'To review',
      go: 'transactions',
      review: true,
    }] : []),
    ...(categoryFixes.length > 0 ? [{
      key: 'category-fixes',
      title: '🏷️ Categories to check',
      detail: `${categoryFixes.length} recent merchant${categoryFixes.length !== 1 ? 's' : ''} look${categoryFixes.length === 1 ? 's' : ''} like the wrong category`,
      badge: 'To review',
      go: 'transactions',
      review: true,
    }] : []),
    ...spendingByCategory.filter(c => c.isOver).map(c => ({
      key: `over-${c.category}`,
      title: `${getCategoryConfig(c.category, 'expense').icon} ${c.category}`,
      detail: `${fmt.currency(c.amount - c.limit)} over your ${fmt.currency(c.limit)} budget`,
      badge: 'Over budget',
      go: 'budget',
    })),
  ];
  const upNext = upcoming.filter(r => r.days > NEEDS_YOU_DAYS).slice(0, 5);

  const cashFlow = useMemo(() => {
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(today.getFullYear(), today.getMonth() - (5 - i), 1);
      const ym = monthISO(d);
      return {
        label: d.toLocaleDateString('en-US', { month: 'short' }),
        income: getMonthIncome(ym),
        expenses: getMonthExpenses(ym),
      };
    });
  }, [getMonthIncome, getMonthExpenses]);// eslint-disable-line react-hooks/exhaustive-deps

  const hasAnyData = monthIncome > 0 || monthExpenses > 0 || state.transactions.length > 0;

  const mood = !hasAnyData
    ? { text: 'let’s begin.', cls: 'text-primary' }
    : monthNet >= 0
      ? { text: 'you’re ahead.', cls: 'text-income' }
      : { text: 'spending is ahead.', cls: 'text-expense' };

  // Side-panel cards: in the main flow on phones and tablets, in a right-hand column on
  // wide screens (rendered twice, each copy hidden at the other size).
  const glance = (
    <Section label="At a glance">
      <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
        <StatTile label="Net" value={fmt.currency(netWorth)} sub="saved − owed" tone={netWorth >= 0 ? 'income' : 'expense'} />
        <StatTile
          label="Kept"
          value={monthIncome > 0 ? (savingsRate >= 0 ? fmt.percent(savingsRate) : 'None') : '—'}
          sub={monthIncome > 0 ? (savingsRate >= 0 ? 'of this month’s pay' : 'spent it all') : 'no pay logged'}
          tone={savingsRate >= 20 ? 'income' : savingsRate >= 10 ? 'attention' : 'muted'}
        />
        <StatTile
          label="Debt"
          value={fmt.currency(totalDebt)}
          sub={`on ${state.debts.length} debt${state.debts.length !== 1 ? 's' : ''}`}
          tone={totalDebt > 0 ? 'expense' : 'income'}
          onClick={() => onNavigate('debt')}
        />
      </div>
    </Section>
  );

  const whereItWent = (
    <Card className="h-full">
      <CardContent className="pt-5 space-y-4">
        <CardHead eyebrow="This month" title="Where your money went" action="Budget" onAction={() => onNavigate('budget')} />
        {spendingByCategory.length > 0
          ? <SpendingBreakdown data={spendingByCategory} total={monthExpenses} />
          : <EmptyChart label="No expenses logged yet" />}
      </CardContent>
    </Card>
  );

  const recentActivity = (
    <Card className="h-full">
      <CardContent className="pt-5 space-y-3">
        <CardHead eyebrow="Latest" title="Recent activity" action="All" onAction={() => onNavigate('transactions')} />
        {recent.length > 0 ? (
          <div className="divide-y divide-border/60">
            {recent.map(t => {
              const cat = getCategoryConfig(t.category, t.type);
              return (
                <div key={t.id} className="flex items-center gap-3 py-2.5">
                  <div
                    className="icon-badge w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0"
                    style={{ backgroundColor: withAlpha(cat.color, 0.16) }}
                  >
                    {cat.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{t.name}</div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground truncate">{fmt.dateShort(t.date)} · {t.category}</div>
                  </div>
                  <span className={cn('text-sm font-semibold tabular-nums shrink-0', t.type === 'income' ? 'amt-in text-income' : 'amt-out text-foreground')}>
                    {t.type === 'income' ? '+' : '−'}{fmt.currency(t.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyChart label="No transactions yet" />
        )}
      </CardContent>
    </Card>
  );

  const goals = state.savingsGoals.length > 0 && (
    <Section label="Savings goals" action={{ label: 'All goals', onClick: () => onNavigate('savings') }}>
      {goalRings ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-3">
          {state.savingsGoals.slice(0, 4).map(g => {
            const pct = g.targetAmount > 0 ? Math.min(100, ((g.currentAmount || 0) / g.targetAmount) * 100) : 0;
            return (
              <button key={g.id} onClick={() => onNavigate('savings')} className="goal-tile rounded-3xl p-4 flex flex-col items-center text-center gap-2 transition-transform active:scale-[0.98]">
                <ProgressRing pct={pct} size={76} stroke={7} label={`${g.name}: ${fmt.percent(pct)}`}>
                  <span className="text-xl">{g.icon}</span>
                </ProgressRing>
                <div className="text-sm font-semibold truncate max-w-full">{g.name}</div>
                <div className="text-xs tabular-nums opacity-80">{fmt.percent(pct)} · {fmt.currency(g.currentAmount || 0)}</div>
              </button>
            );
          })}
        </div>
      ) : (
      <Card>
        <CardContent className="pt-5 space-y-5">
          {state.savingsGoals.slice(0, 3).map(g => {
            const pct = g.targetAmount > 0 ? Math.min(100, ((g.currentAmount || 0) / g.targetAmount) * 100) : 0;
            const done = pct >= 100;
            return (
              <div key={g.id} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground min-w-0">
                    <span>{g.icon}</span>
                    <span className="truncate">{g.name}</span>
                  </span>
                  {done ? (
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-heart">
                      <span className="w-2 h-2 rounded-full bg-heart animate-heartbeat" /> Reached
                    </span>
                  ) : (
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmt.percent(pct)}</span>
                  )}
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${pct}%`, backgroundColor: done ? 'rgb(var(--heart))' : 'rgb(var(--income))' }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>{fmt.currency(g.currentAmount || 0)}</span>
                  <span>{fmt.currency(g.targetAmount)}</span>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
      )}
    </Section>
  );

  const greeting = getGreeting();
  const dateLabel = today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const monthName = today.toLocaleDateString('en-US', { month: 'long' });

  return (
    <div className="space-y-8 lg:space-y-10">
      {/* Greeting + this month (side by side from tablet landscape up) */}
      {layout !== 'classic' ? (
        <DesignHero
          layout={layout} greeting={greeting} mood={mood} date={dateLabel} monthName={monthName}
          income={monthIncome} expenses={monthExpenses} net={monthNet}
        />
      ) : (
      <div className="grid gap-6 lg:gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-end">
        <header className="flex items-end justify-between gap-4">
          <div>
            <div className="eyebrow mb-3">
              {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
            <h1 className="font-display text-[34px] sm:text-[42px] xl:text-[48px] leading-[1.05] tracking-tight text-foreground">
              {getGreeting()},<br />
              <em className={cn('italic font-light', mood.cls)}>{mood.text}</em>
            </h1>
          </div>
        </header>
        <MonthBalance income={monthIncome} expenses={monthExpenses} net={monthNet} monthName={monthName} />
      </div>
      )}

      {!hasAnyData && (
        <Card className="needs-you">
          <CardContent className="pt-5">
            <div className="eyebrow !text-attention mb-2">Start here</div>
            <p className="font-display text-xl text-foreground">Add your first transaction</p>
            <p className="text-sm text-muted-foreground mt-1">
              Log a paycheck or a purchase and this page fills in: your month, what’s due, and where it went.
            </p>
            <Button size="sm" className="mt-4" onClick={onQuickAdd}>
              Add transaction <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-8 lg:gap-10 xl:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] xl:items-start">
        {/* ── Main column ─────────────────────────────────────── */}
        <div className="space-y-8 lg:space-y-10 min-w-0">
          <div className={cn('grid gap-8 items-start', upNext.length > 0 && 'lg:grid-cols-2 lg:gap-6')}>
            {/* Needs you */}
            <Section label="Needs you" count={needsYou.length}>
              {needsYou.length > 0 ? (
                <div className="space-y-2.5">
                  {needsYou.map(item => (
                    <button
                      key={item.key}
                      onClick={() => {
                        if (item.review) { try { sessionStorage.setItem('financeos_activity_view', 'review'); } catch { /* ignore */ } }
                        onNavigate(item.go);
                      }}
                      className="needs-you w-full text-left rounded-2xl border px-4 py-3.5 flex items-center gap-3 transition-transform active:scale-[0.99]"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <span className="font-semibold text-[15px] text-foreground truncate">{item.title}</span>
                          <Badge variant="attention" className="shrink-0">{item.badge}</Badge>
                        </div>
                        {item.detail && <div className="text-sm text-muted-foreground mt-0.5 tabular-nums">{item.detail}</div>}
                      </div>
                      <ChevronRight className="w-4 h-4 text-muted-foreground/60 shrink-0" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-4">
                  <span className="w-2 h-2 rounded-full bg-income" />
                  <p className="text-sm text-muted-foreground">Nothing needs you right now.</p>
                </div>
              )}
            </Section>

            {/* Up next */}
            {upNext.length > 0 && (
              <Section label="Up next" action={{ label: 'Manage', onClick: () => onNavigate('subscriptions') }}>
                <Card>
                  <div className="divide-y divide-border">
                    {upNext.map(r => {
                      const destination = r.kind === 'debt' || r.kind === 'promo' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions';
                      return (
                        <button
                          key={r.id}
                          onClick={() => onNavigate(destination)}
                          className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-foreground/[0.03] transition-colors first:rounded-t-2xl last:rounded-b-2xl"
                        >
                          <div className="w-10 shrink-0 text-center">
                            <div className="font-display text-xl leading-none text-foreground">{r.days}</div>
                            <div className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground mt-0.5">days</div>
                          </div>
                          <div className="flex-1 min-w-0 text-sm font-medium text-foreground truncate">
                            {REMINDER_KIND_ICON[r.kind]} {r.name}
                          </div>
                          {r.amount != null && (
                            <div className="text-sm font-semibold text-foreground tabular-nums shrink-0">{fmt.currency(r.amount)}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </Card>
              </Section>
            )}
          </div>

          <div className="xl:hidden">{glance}</div>

          {/* AI coach */}
          {hasAnyData && <CoachCard onNavigate={onNavigate} />}

          <DebtHealthCard hideWhenEmpty onOpen={() => onNavigate('afford')} />

          {/* Cash flow chart */}
          <Card>
            <CardContent className="pt-5 space-y-3">
              <CardHead eyebrow="Last 6 months" title="Money in, money out" />
              {cashFlow.some(m => m.income > 0 || m.expenses > 0)
                ? <CashFlowChart data={cashFlow} />
                : <EmptyChart label="Add transactions to see your cash flow" />}
            </CardContent>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2 xl:hidden items-stretch">
            {whereItWent}
            {recentActivity}
          </div>
          {goals && <div className="xl:hidden">{goals}</div>}
        </div>

        {/* ── Side column (wide screens) ──────────────────────── */}
        <aside className="hidden xl:block space-y-8 min-w-0">
          {glance}
          {whereItWent}
          {recentActivity}
          {goals}
        </aside>
      </div>
    </div>
  );
}

// ── Helper ──────────────────────────────────────────────────────────────────

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

// ── Sub-components ──────────────────────────────────────────────────────────

function Section({ label, count, action, children }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="eyebrow !font-mono flex items-center gap-2">
          {label}
          {count > 0 && (
            <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-attention/15 text-attention text-[10px]">
              {count}
            </span>
          )}
        </h2>
        {action && <LinkButton onClick={action.onClick}>{action.label}</LinkButton>}
      </div>
      {children}
    </section>
  );
}

function LinkButton({ onClick, children }) {
  return (
    <button
      onClick={onClick}
      className="text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-0.5 shrink-0 transition-colors"
    >
      {children} <ArrowRight className="w-3 h-3" />
    </button>
  );
}

/** Money in (sage) and money out (peach) sharing one bar, meeting at a point. */
function MonthBalance({ income, expenses, net, monthName }) {
  const total = income + expenses;
  const inPct = total > 0 ? (income / total) * 100 : 50;
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="font-display text-4xl leading-none tracking-tight text-foreground tabular-nums">
            {net < 0 && '−'}{fmt.currency(Math.abs(net))}
          </div>
          <div className="eyebrow mt-2">
            {net >= 0 ? `left so far in ${monthName}` : `more out than in so far in ${monthName}`}
          </div>
        </div>
      </div>
      <div className="relative h-2 flex gap-[3px]" role="img" aria-label={`Income ${fmt.currency(income)}, spending ${fmt.currency(expenses)}`}>
        <div className="h-full rounded-l-full bg-income transition-all duration-700" style={{ width: `${inPct}%`, opacity: total ? 1 : 0.25 }} />
        <div className="h-full rounded-r-full bg-expense transition-all duration-700 flex-1" style={{ opacity: total ? 1 : 0.25 }} />
        {total > 0 && (
          <span
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-background border-2 border-foreground/80 transition-all duration-700"
            style={{ left: `${inPct}%` }}
          />
        )}
      </div>
      <div className="flex items-center justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
        <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-income" /> Came in <b className="text-foreground font-medium">{fmt.currency(income)}</b></span>
        <span className="flex items-center gap-1.5">Went out <b className="text-foreground font-medium">{fmt.currency(expenses)}</b> <span className="w-1.5 h-1.5 rounded-full bg-expense" /></span>
      </div>
    </div>
  );
}


function CashFlowChart({ data }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const { theme } = useTheme();

  useEffect(() => {
    if (!canvasRef.current) return;
    if (chartRef.current) chartRef.current.destroy();
    const ct = chartTheme();

    chartRef.current = new Chart(canvasRef.current, {
      type: 'bar',
      data: {
        labels: data.map(d => d.label),
        datasets: [
          {
            label: 'In',
            data: data.map(d => d.income),
            backgroundColor: ct.income,
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.7,
            categoryPercentage: 0.6,
          },
          {
            label: 'Out',
            data: data.map(d => d.expenses),
            backgroundColor: ct.expense,
            borderRadius: 6,
            borderSkipped: false,
            barPercentage: 0.7,
            categoryPercentage: 0.6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: ct.legend,
          tooltip: {
            ...ct.tooltip,
            callbacks: { label: c => ` ${c.dataset.label}: ${fmt.currency(c.raw)}` },
          },
        },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: ct.tick },
          y: {
            grid: { color: ct.grid },
            border: { display: false },
            ticks: { ...ct.tick, maxTicksLimit: 5, callback: v => fmt.currency(v) },
            beginAtZero: true,
          },
        },
      },
    });

    return () => { chartRef.current?.destroy(); chartRef.current = null; };
  }, [data, theme]);

  return <div className="h-48 sm:h-56 lg:h-64"><canvas ref={canvasRef} /></div>;
}

function SpendingBreakdown({ data, total }) {
  return (
    <div className="space-y-3">
      {data.map(({ category, amount, limit, isOver }) => {
        const cat = getCategoryConfig(category, 'expense');
        const pct = total > 0 ? (amount / total) * 100 : 0;
        return (
          <div key={category} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="flex items-center gap-1.5 text-foreground font-semibold min-w-0">
                <span>{cat.icon}</span>
                <span className="truncate">{category}</span>
                {isOver && <Badge variant="attention" className="!py-0">Over</Badge>}
              </span>
              <span className={cn('font-mono tabular-nums shrink-0', isOver ? 'text-attention' : 'text-muted-foreground')}>
                {fmt.currency(amount)}{limit > 0 ? ` of ${fmt.currency(limit)} budget` : ` · ${fmt.percent(pct)} of spending`}
              </span>
            </div>
            <div className="h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-700"
                style={{ width: `${pct}%`, backgroundColor: isOver ? 'rgb(var(--gold))' : cat.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EmptyChart({ label }) {
  return (
    <div className="h-32 flex flex-col items-center justify-center gap-2">
      <p className="text-sm text-muted-foreground text-center">{label}</p>
    </div>
  );
}

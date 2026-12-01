import { useMemo, useRef, useEffect } from 'react';
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from 'chart.js';
import { Plus, ArrowRight, ChevronRight } from 'lucide-react';
import { useFinance, useSelectors } from '../../context/FinanceContext.jsx';
import { fmt, monthISO } from '../../utils/formatters.js';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { Card, CardHeader, CardTitle, CardContent } from '../ui/card.jsx';
import { Button } from '../ui/button.jsx';
import { Badge } from '../ui/badge.jsx';
import { cn } from '../../lib/utils.js';
import { useTheme } from '../../hooks/useTheme.js';
import { chartTheme, withAlpha } from '../../lib/chartTheme.js';
import { getUpcomingReminders, REMINDER_KIND_ICON } from '../../utils/reminders.js';
import { CoachCard } from '../AI/CoachCard.jsx';

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

// Anything due within this many days is "waiting on you"; the rest is "up next".
const NEEDS_YOU_DAYS = 3;

export function Dashboard({ onNavigate, onQuickAdd }) {
  const { state } = useFinance();
  const { getMonthIncome, getMonthExpenses, getMonthTransactions, totalSaved, totalDebt } = useSelectors();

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

  const recent = [...state.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  // Spending by category this month, with each category's budget limit (if set)
  // so over-budget categories can be flagged.
  const spendingByCategory = useMemo(() => {
    const txs = getMonthTransactions(thisMonth).filter(t => t.type === 'expense');
    const map = {};
    txs.forEach((t) => { map[t.category] = (map[t.category] || 0) + t.amount; });
    const limitByName = Object.fromEntries(state.budgetCategories.map((c) => [c.name, c.limit || 0]));
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([category, amount]) => {
        const limit = limitByName[category] || 0;
        return { category, amount, limit, isOver: limit > 0 && amount > limit };
      });
  }, [getMonthTransactions, thisMonth, state.budgetCategories]);

  // "Needs you": anything due in the next few days (or overdue), plus over-budget categories.
  const needsYou = [
    ...upcoming.filter(r => r.days <= NEEDS_YOU_DAYS).map(r => ({
      key: r.id,
      title: `${REMINDER_KIND_ICON[r.kind] ?? ''} ${r.name}`.trim(),
      detail: r.amount != null ? fmt.currency(r.amount) : null,
      badge: r.days < 0 ? 'Overdue' : r.days === 0 ? 'Due today' : r.days === 1 ? 'Tomorrow' : `In ${r.days} days`,
      go: r.kind === 'debt' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions',
    })),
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
      : { text: 'a little over.', cls: 'text-expense' };

  return (
    <div className="space-y-8">
      {/* Greeting */}
      <header className="flex items-end justify-between gap-4">
        <div>
          <div className="eyebrow mb-3">
            {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </div>
          <h1 className="font-display text-[34px] sm:text-[42px] leading-[1.05] tracking-tight text-foreground">
            {getGreeting()},<br />
            <em className={cn('italic font-light', mood.cls)}>{mood.text}</em>
          </h1>
        </div>
        <Button size="sm" variant="outline" className="hidden sm:inline-flex lg:hidden" onClick={onQuickAdd}>
          <Plus className="w-4 h-4" /> Add
        </Button>
      </header>

      {/* This month: money in vs money out */}
      <MonthBalance income={monthIncome} expenses={monthExpenses} net={monthNet} />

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

      {/* Needs you */}
      <Section label="Needs you" count={needsYou.length}>
        {needsYou.length > 0 ? (
          <div className="space-y-2.5">
            {needsYou.map(item => (
              <button
                key={item.key}
                onClick={() => onNavigate(item.go)}
                className="needs-you w-full text-left rounded-[20px] border px-4 py-3.5 flex items-center gap-3 transition-transform active:scale-[0.99]"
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
          <div className="flex items-center gap-3 rounded-[20px] border border-dashed border-border px-4 py-4">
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
                const destination = r.kind === 'debt' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions';
                return (
                  <button
                    key={r.id}
                    onClick={() => onNavigate(destination)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-foreground/[0.03] transition-colors first:rounded-t-[20px] last:rounded-b-[20px]"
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

      {/* At a glance */}
      <Section label="At a glance">
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          <Glance label="Net worth" value={fmt.currency(netWorth)} sub="savings − debt" tone={netWorth >= 0 ? 'income' : 'expense'} />
          <Glance
            label="Saving"
            value={fmt.percent(savingsRate)}
            sub="of income"
            tone={savingsRate >= 20 ? 'income' : savingsRate >= 10 ? 'attention' : 'muted'}
          />
          <Glance
            label="Debt"
            value={fmt.currency(totalDebt)}
            sub={`${state.debts.length} account${state.debts.length !== 1 ? 's' : ''}`}
            tone={totalDebt > 0 ? 'expense' : 'income'}
            onClick={() => onNavigate('debt')}
          />
        </div>
      </Section>

      {/* AI coach */}
      {hasAnyData && <CoachCard onNavigate={onNavigate} />}

      {/* Cash flow chart */}
      <Card>
        <CardHeader className="pb-2">
          <div className="eyebrow">Last 6 months</div>
          <CardTitle>Money in, money out</CardTitle>
        </CardHeader>
        <CardContent>
          {cashFlow.some(m => m.income > 0 || m.expenses > 0)
            ? <CashFlowChart data={cashFlow} />
            : <EmptyChart label="Add transactions to see your cash flow" />}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Spending by category */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="eyebrow">This month</div>
                <CardTitle>Where it went</CardTitle>
              </div>
              <LinkButton onClick={() => onNavigate('budget')}>Budget</LinkButton>
            </div>
          </CardHeader>
          <CardContent>
            {spendingByCategory.length > 0
              ? <SpendingBreakdown data={spendingByCategory} total={monthExpenses} />
              : <EmptyChart label="No expenses logged yet" />}
          </CardContent>
        </Card>

        {/* Recent transactions */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="eyebrow">Latest</div>
                <CardTitle>Recent activity</CardTitle>
              </div>
              <LinkButton onClick={() => onNavigate('transactions')}>All</LinkButton>
            </div>
          </CardHeader>
          <CardContent>
            {recent.length > 0 ? (
              <div className="space-y-0.5">
                {recent.map(t => {
                  const cat = getCategoryConfig(t.category, t.type);
                  return (
                    <div key={t.id} className="flex items-center gap-3 py-2">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0"
                        style={{ backgroundColor: withAlpha(cat.color, 0.16) }}
                      >
                        {cat.icon}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-foreground truncate">{t.name}</div>
                        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{fmt.dateShort(t.date)} · {t.category}</div>
                      </div>
                      <span className={cn(
                        'text-sm font-semibold tabular-nums shrink-0',
                        t.type === 'income' ? 'text-income' : 'text-foreground'
                      )}>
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
      </div>

      {/* Savings goals preview */}
      {state.savingsGoals.length > 0 && (
        <Section label="Savings goals" action={{ label: 'All goals', onClick: () => onNavigate('savings') }}>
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
        </Section>
      )}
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
function MonthBalance({ income, expenses, net }) {
  const total = income + expenses;
  const inPct = total > 0 ? (income / total) * 100 : 50;
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="font-display text-4xl leading-none tracking-tight text-foreground tabular-nums">
            {net < 0 && '−'}{fmt.currency(Math.abs(net))}
          </div>
          <div className="eyebrow mt-2">{net >= 0 ? 'left this month' : 'over this month'}</div>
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
        <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-income" /> In <b className="text-foreground font-medium">{fmt.currency(income)}</b></span>
        <span className="flex items-center gap-1.5">Out <b className="text-foreground font-medium">{fmt.currency(expenses)}</b> <span className="w-1.5 h-1.5 rounded-full bg-expense" /></span>
      </div>
    </div>
  );
}

function Glance({ label, value, sub, tone, onClick }) {
  const tones = {
    income: 'bg-income',
    expense: 'bg-expense',
    attention: 'bg-attention',
    muted: 'bg-muted-foreground/40',
  };
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      onClick={onClick}
      className="text-left rounded-[18px] border border-border bg-card/80 px-3 py-3 sm:px-4 sm:py-4 min-w-0 transition-colors hover:border-foreground/15"
    >
      <div className="flex items-center gap-1.5">
        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', tones[tone] ?? tones.muted)} />
        <span className="eyebrow !text-[9.5px] truncate">{label}</span>
      </div>
      <div className="font-display text-lg sm:text-2xl leading-tight text-foreground mt-2 tabular-nums truncate">{value}</div>
      <div className="text-[11px] text-muted-foreground truncate">{sub}</div>
    </Comp>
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

  return <div className="h-48"><canvas ref={canvasRef} /></div>;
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
                {fmt.currency(amount)}{limit > 0 ? ` / ${fmt.currency(limit)}` : ` · ${fmt.percent(pct)}`}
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

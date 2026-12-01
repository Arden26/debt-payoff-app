import { useMemo, useRef, useEffect } from 'react';
import { Chart, DoughnutController, ArcElement, BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend } from 'chart.js';
import { TrendingUp, TrendingDown, Wallet, CreditCard, Plus, ArrowRight, AlertCircle } from 'lucide-react';
import { useFinance, useSelectors } from '../../context/FinanceContext.jsx';
import { fmt, monthISO } from '../../utils/formatters.js';
import { getCategoryConfig } from '../../utils/categoryConfig.js';
import { Card, CardHeader, CardTitle, CardContent } from '../ui/card.jsx';
import { Button } from '../ui/button.jsx';
import { Progress } from '../ui/progress.jsx';
import { Badge } from '../ui/badge.jsx';
import { cn } from '../../lib/utils.js';
import { getUpcomingReminders, REMINDER_KIND_ICON } from '../../utils/reminders.js';

Chart.register(DoughnutController, ArcElement, BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

export function Dashboard({ onNavigate }) {
  const { state } = useFinance();
  const { getMonthIncome, getMonthExpenses, getMonthTransactions, totalSaved, totalDebt } = useSelectors();

  const today = new Date();
  const thisMonth = monthISO(today);
  const monthIncome = getMonthIncome(thisMonth);
  const monthExpenses = getMonthExpenses(thisMonth);
  const netWorth = totalSaved - totalDebt;
  const savingsRate = monthIncome > 0 ? ((monthIncome - monthExpenses) / monthIncome) * 100 : 0;
  const monthNet = monthIncome - monthExpenses;

  // Upcoming payments & deadlines — bills, subscriptions, debts with a due
  // day, and savings goal deadlines. Same utility the reminder
  // notifications use, so this card always matches what you'd get notified
  // about (see Reminders in the sidebar).
  const upcoming = useMemo(
    () => getUpcomingReminders(state, { withinDays: 14 }).slice(0, 5),
    [state]
  );

  const recent = [...state.transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

  // Spending by category this month — also carries each category's budget
  // limit (if one is set in the Budget tab) so this card can flag overages
  // instead of just repeating the same totals shown there with nothing added.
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

  const overBudgetCount = spendingByCategory.filter((c) => c.isOver).length;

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

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground">
            {getGreeting()}
          </h1>
          <p className="text-sm text-muted-foreground">
            {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
        </div>
        <Button size="sm" onClick={() => onNavigate('transactions')}>
          <Plus className="w-4 h-4" />
          Add
        </Button>
      </div>

      {/* Empty state nudge */}
      {!hasAnyData && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="pt-5">
            <div className="flex gap-3">
              <AlertCircle className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">Welcome to FinanceOS!</p>
                <p className="text-xs text-muted-foreground">Start by adding your income and first transaction to see your dashboard come to life.</p>
                <Button size="sm" className="mt-2" onClick={() => onNavigate('transactions')}>
                  Add first transaction
                  <ArrowRight className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Hero stat cards */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard
          label="Net Worth"
          value={fmt.currency(netWorth)}
          sub="savings − debt"
          positive={netWorth >= 0}
          Icon={Wallet}
          iconColor="text-primary"
          iconBg="bg-primary/10"
        />
        <StatCard
          label="This Month"
          value={fmt.currency(Math.abs(monthNet))}
          sub={monthNet >= 0 ? 'surplus' : 'deficit'}
          positive={monthNet >= 0}
          Icon={monthNet >= 0 ? TrendingUp : TrendingDown}
          iconColor={monthNet >= 0 ? 'text-emerald-600' : 'text-destructive'}
          iconBg={monthNet >= 0 ? 'bg-emerald-100' : 'bg-destructive/10'}
        />
      </div>

      {/* Secondary stats */}
      <div className="grid grid-cols-2 gap-3">
        <MiniStat label="Savings Rate" value={fmt.percent(savingsRate)} sub={`${fmt.currency(monthIncome)} income`} accent={savingsRate >= 20 ? 'green' : savingsRate >= 10 ? 'amber' : 'default'} />
        <MiniStat label="Total Debt" value={fmt.currency(totalDebt)} sub={`${state.debts.length} account${state.debts.length !== 1 ? 's' : ''}`} accent={totalDebt > 0 ? 'red' : 'green'} />
      </div>

      {/* Cash flow chart */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Income vs Expenses</CardTitle>
          <p className="text-xs text-muted-foreground">Last 6 months</p>
        </CardHeader>
        <CardContent>
          {cashFlow.some(m => m.income > 0 || m.expenses > 0)
            ? <CashFlowChart data={cashFlow} />
            : <EmptyChart label="Add transactions to see your cash flow" onNavigate={onNavigate} />}
        </CardContent>
      </Card>

      {/* Spending + recent in a grid on tablet+ */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Spending by category */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">
                Spending This Month
                {overBudgetCount > 0 && (
                  <Badge variant="destructive" className="ml-2 text-[10px] px-1.5 py-0 align-middle">
                    {overBudgetCount} over budget
                  </Badge>
                )}
              </CardTitle>
              <button onClick={() => onNavigate('budget')} className="text-xs text-primary hover:underline flex items-center gap-0.5 shrink-0">
                View Budget <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </CardHeader>
          <CardContent>
            {spendingByCategory.length > 0
              ? <SpendingBreakdown data={spendingByCategory} total={monthExpenses} />
              : <EmptyChart label="No expenses logged yet" onNavigate={onNavigate} />}
          </CardContent>
        </Card>

        {/* Recent transactions */}
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Recent</CardTitle>
              <button onClick={() => onNavigate('transactions')} className="text-xs text-primary hover:underline flex items-center gap-0.5">
                View all <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </CardHeader>
          <CardContent>
            {recent.length > 0 ? (
              <div className="space-y-1">
                {recent.map(t => {
                  const cat = getCategoryConfig(t.category, t.type);
                  return (
                    <div key={t.id} className="flex items-center gap-3 py-2">
                      <div className="w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0" style={{ backgroundColor: cat.color + '18' }}>
                        {cat.icon}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">{t.name}</div>
                        <div className="text-xs text-muted-foreground">{fmt.dateShort(t.date)}</div>
                      </div>
                      <span className={cn(
                        'text-sm font-semibold tabular-nums shrink-0',
                        t.type === 'income' ? 'text-emerald-600' : 'text-foreground'
                      )}>
                        {t.type === 'income' ? '+' : '−'}{fmt.currency(t.amount)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyChart label="No transactions yet" onNavigate={onNavigate} />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Upcoming bills */}
      {upcoming.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Upcoming (14 days)</CardTitle>
              <button onClick={() => onNavigate('subscriptions')} className="text-xs text-primary hover:underline flex items-center gap-0.5">
                Manage <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              {upcoming.map(r => {
                const destination = r.kind === 'debt' ? 'debt' : r.kind === 'savings' ? 'savings' : 'subscriptions';
                return (
                  <button
                    key={r.id}
                    onClick={() => onNavigate(destination)}
                    className="w-full flex items-center gap-3 py-2 text-left rounded-lg hover:bg-muted/60 transition-colors"
                  >
                    <div className="w-8 h-8 rounded-xl flex items-center justify-center text-xs font-bold shrink-0 bg-muted text-muted-foreground">
                      {r.days === 0 ? '!' : r.days}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">
                        {REMINDER_KIND_ICON[r.kind]} {r.name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {r.days === 0 ? 'Due today' : r.days === 1 ? 'Due tomorrow' : `In ${r.days} days`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      {r.amount != null && (
                        <div className="text-sm font-semibold text-foreground tabular-nums">{fmt.currency(r.amount)}</div>
                      )}
                      {r.days <= 3 && (
                        <Badge variant={r.days === 0 ? 'destructive' : 'warning'} className="text-[10px] px-1.5 py-0">
                          {r.days === 0 ? 'Today' : r.days === 1 ? 'Tomorrow' : `${r.days}d`}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Savings goals preview */}
      {state.savingsGoals.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">Savings Goals</CardTitle>
              <button onClick={() => onNavigate('savings')} className="text-xs text-primary hover:underline flex items-center gap-0.5">
                View all <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {state.savingsGoals.slice(0, 3).map(g => {
                const pct = Math.min(100, ((g.currentAmount || 0) / g.targetAmount) * 100);
                return (
                  <div key={g.id} className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                        <span>{g.icon}</span>
                        <span className="truncate max-w-[160px]">{g.name}</span>
                      </span>
                      <span className="text-xs font-semibold tabular-nums" style={{ color: g.color }}>
                        {fmt.percent(pct)}
                      </span>
                    </div>
                    <Progress
                      value={pct}
                      indicatorClassName="transition-all"
                      style={{ '--tw-ring-color': g.color }}
                    />
                    <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                      <span>{fmt.currency(g.currentAmount || 0)}</span>
                      <span>{fmt.currency(g.targetAmount)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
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

function StatCard({ label, value, sub, positive, Icon, iconColor, iconBg }) {
  return (
    <Card>
      <CardContent className="pt-4 pb-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className={cn('w-8 h-8 rounded-xl flex items-center justify-center shrink-0', iconBg)}>
            <Icon className={cn('w-4 h-4', iconColor)} />
          </div>
          <span className={cn(
            'text-xs font-medium px-1.5 py-0.5 rounded-full',
            positive ? 'bg-emerald-100 text-emerald-700' : 'bg-destructive/10 text-destructive'
          )}>
            {positive ? '↑' : '↓'}
          </span>
        </div>
        <div className="font-bold text-lg text-foreground leading-none tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground mt-1">{label}</div>
        <div className="text-[10px] text-muted-foreground/70 mt-0.5">{sub}</div>
      </CardContent>
    </Card>
  );
}

function MiniStat({ label, value, sub, accent }) {
  const colors = {
    green: 'text-emerald-600',
    red: 'text-destructive',
    amber: 'text-amber-600',
    default: 'text-foreground',
  };
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <div className={cn('text-base font-bold tabular-nums', colors[accent] || colors.default)}>{value}</div>
      <div className="text-xs font-medium text-foreground mt-0.5">{label}</div>
      <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{sub}</div>
    </div>
  );
}

function CashFlowChart({ data }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (chartRef.current) chartRef.current.destroy();

    chartRef.current = new Chart(canvasRef.current, {
      type: 'bar',
      data: {
        labels: data.map(d => d.label),
        datasets: [
          {
            label: 'Income',
            data: data.map(d => d.income),
            backgroundColor: '#10b98120',
            borderColor: '#10b981',
            borderWidth: 2,
            borderRadius: 5,
          },
          {
            label: 'Expenses',
            data: data.map(d => d.expenses),
            backgroundColor: '#ef444420',
            borderColor: '#ef4444',
            borderWidth: 2,
            borderRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: { boxWidth: 10, font: { size: 11 }, color: '#64748b', padding: 12 },
          },
          tooltip: {
            callbacks: { label: c => ` ${c.dataset.label}: ${fmt.currency(c.raw)}` },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' } },
          y: {
            grid: { color: '#f1f5f9' },
            ticks: { callback: v => fmt.currency(v), font: { size: 11 }, color: '#94a3b8' },
            beginAtZero: true,
          },
        },
      },
    });

    return () => { chartRef.current?.destroy(); chartRef.current = null; };
  }, [data]);

  return <div className="h-44"><canvas ref={canvasRef} /></div>;
}

function SpendingBreakdown({ data, total }) {
  return (
    <div className="space-y-2.5">
      {data.map(({ category, amount, limit, isOver }) => {
        const cat = getCategoryConfig(category, 'expense');
        const pct = total > 0 ? (amount / total) * 100 : 0;
        return (
          <div key={category} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 text-foreground font-medium">
                <span>{cat.icon}</span>
                <span className="truncate max-w-[100px]">{category}</span>
                {isOver && <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Over</Badge>}
              </span>
              <span className={cn('tabular-nums', isOver ? 'text-destructive font-medium' : 'text-muted-foreground')}>
                {fmt.currency(amount)}{limit > 0 ? ` / ${fmt.currency(limit)}` : ` · ${fmt.percent(pct)}`}
              </span>
            </div>
            <div className="h-1.5 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, backgroundColor: isOver ? '#ef4444' : cat.color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EmptyChart({ label, onNavigate }) {
  return (
    <div className="h-32 flex flex-col items-center justify-center gap-2">
      <p className="text-sm text-muted-foreground text-center">{label}</p>
    </div>
  );
}

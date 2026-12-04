import { useEffect, useMemo, useRef } from 'react';
import { Chart } from 'chart.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { debtProgress } from '../../utils/debtProgress.js';
import { formatCurrency, STRATEGY_LABELS } from '../../utils/debtCalc.js';
import { useTheme } from '../../hooks/useTheme.js';
import { chartTheme, withAlpha } from '../../lib/chartTheme.js';
import { CardHead } from '../ui/layout.jsx';
import { cn } from '../../lib/utils.js';
import '../PayoffChart.jsx'; // registers the line chart pieces

const monthLabel = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How the debts are doing against the plan that started on a date, with the two paths on a chart. */
export function ProgressCard({ className }) {
  const { state, dispatch } = useFinance();
  const progress = useMemo(() => debtProgress(state), [state.debtPlan, state.debtHistory, state.debts]); // eslint-disable-line react-hooks/exhaustive-deps
  const canvasRef = useRef(null);
  const { theme } = useTheme();

  const newDebts = useMemo(() => {
    const ids = new Set(state.debtPlan?.debtIds || []);
    return (state.debts || []).filter((d) => !ids.has(d.id) && parseFloat(d.balance) > 0);
  }, [state.debtPlan, state.debts]);

  useEffect(() => {
    if (!canvasRef.current || !progress) return undefined;
    const ct = chartTheme();
    // Show the plan up to a year past today, so the recent months are readable.
    const now = progress.chart.findIndex((r) => r.actual != null && r.month === progress.chart.filter((x) => x.actual != null).pop()?.month);
    const rows = now < 0 ? progress.chart : progress.chart.slice(0, now + 13);
    const chart = new Chart(canvasRef.current, {
      type: 'line',
      data: {
        labels: rows.map((r) => monthLabel(r.month)),
        datasets: [
          {
            label: 'Actual',
            data: rows.map((r) => r.actual),
            borderColor: ct.income,
            backgroundColor: ct.income,
            borderWidth: 2.5,
            pointRadius: 3,
            spanGaps: true,
            tension: 0.2,
          },
          {
            label: 'Plan',
            data: rows.map((r) => r.plan),
            borderColor: withAlpha(ct.foreground, 0.5),
            backgroundColor: withAlpha(ct.foreground, 0.5),
            borderDash: [5, 4],
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: ct.legend,
          tooltip: { ...ct.tooltip, callbacks: { label: (c) => (c.raw == null ? null : ` ${c.dataset.label}: ${formatCurrency(c.raw)}`) } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { ...ct.tick, maxTicksLimit: 8 } },
          y: { grid: { color: ct.grid }, border: { display: false }, beginAtZero: true, ticks: { ...ct.tick, callback: (v) => formatCurrency(v) } },
        },
      },
    });
    return () => chart.destroy();
  }, [progress, theme]);

  if (!progress) return null;

  const { status, diff, monthsAhead, actual, expected } = progress;
  const headline = status === 'ahead'
    ? `${formatCurrency(diff)} ahead of plan`
    : status === 'behind'
      ? `${formatCurrency(-diff)} behind plan`
      : 'On track';
  const months = Math.abs(monthsAhead);
  const detail = status === 'ahead' && months > 0
    ? `About ${plural(months, 'month')} ahead.`
    : status === 'behind' && months > 0
      ? `About ${plural(months, 'month')} behind.`
      : '';

  function startOver() {
    if (window.confirm('Start a new plan from today? Progress will be measured from your balances and monthly amount as they are now.')) {
      dispatch({ type: 'RESET_DEBT_PLAN' });
    }
  }

  return (
    <section className={cn('card p-4 md:p-5 min-w-0', className)}>
      <CardHead eyebrow="Progress" title="You vs the plan" className="mb-2" />
      <p className={cn(
        'font-display text-2xl leading-tight',
        status === 'ahead' ? 'text-income' : status === 'behind' ? 'text-expense' : 'text-foreground',
      )}>
        {headline}
      </p>
      <p className="text-sm text-muted-foreground mt-1">
        By today the plan expected {formatCurrency(expected)} left on these debts. You owe {formatCurrency(actual)}. {detail}
      </p>
      <div className="h-52 mt-3"><canvas ref={canvasRef} aria-label="Actual balance compared with the plan" role="img" /></div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          Plan from {dayLabel(progress.startedAt)}: {formatCurrency(progress.startTotal)} at {formatCurrency(progress.budget)}/mo, {STRATEGY_LABELS[progress.strategy] || 'your order'}, debt-free by {monthLabel(progress.finishPlanned)}.
        </span>
        <button onClick={startOver} className="font-semibold text-primary hover:underline">Start a new plan</button>
      </div>
      {newDebts.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          {newDebts.map((d) => d.name).join(', ')} {newDebts.length === 1 ? 'was' : 'were'} added after this plan started, so {newDebts.length === 1 ? 'it isn’t' : 'they aren’t'} counted here. Start a new plan to include {newDebts.length === 1 ? 'it' : 'them'}.
        </p>
      )}
    </section>
  );
}

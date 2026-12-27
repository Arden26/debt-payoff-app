import { useEffect, useMemo, useRef } from 'react';
import { Chart } from 'chart.js';
import { useFinance } from '../../context/FinanceContext.jsx';
import { debtProgress } from '../../utils/debtProgress.js';
import { formatCurrency, STRATEGY_LABELS } from '../../utils/debtCalc.js';
import { useTheme } from '../../hooks/useTheme.js';
import { chartTheme, withAlpha } from '../../lib/chartTheme.js';
import { Why } from '../ux/Why.jsx';
import { cn } from '../../lib/utils.js';
import { confirmSheet } from '../../lib/confirm.js';
import '../PayoffChart.jsx'; // registers the line chart pieces

const monthLabel = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The two paths on a chart. Its own component, so it draws when the card is opened: drawn from
 * the card itself, a folded card had no canvas yet and stayed empty once opened.
 */
function ProgressChart({ progress }) {
  const canvasRef = useRef(null);
  const { theme } = useTheme();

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

  return <div className="h-52 mt-3"><canvas ref={canvasRef} aria-label="Actual balance compared with the plan" role="img" /></div>;
}

/** How the debts are doing against the plan that started on a date. */
export function ProgressCard({ className }) {
  const { state, dispatch } = useFinance();
  const progress = useMemo(() => debtProgress(state), [state.debtPlan, state.debtHistory, state.debts]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!progress) return null;

  const { status, diff, monthsAhead, actual, expected } = progress;
  const headline = status === 'ahead'
    ? `${formatCurrency(diff)} ahead of plan`
    : status === 'behind'
      ? `${formatCurrency(-diff)} behind plan`
      : 'On track';
  const months = Math.abs(monthsAhead);
  const detail = status === 'ahead' && months > 0
    ? `about ${plural(months, 'month')} ahead`
    : status === 'behind' && months > 0
      ? `about ${plural(months, 'month')} behind`
      : '';

  async function startOver() {
    const yes = await confirmSheet({
      message: 'Start a new plan from today? Progress will be measured from your balances and monthly amount as they are now.',
      confirmLabel: 'Start a new plan',
    });
    if (yes) dispatch({ type: 'RESET_DEBT_PLAN' });
  }

  return (
    <section className={cn('card p-4 md:p-5 min-w-0', className)}>
      <h3 className="text-sm font-semibold text-muted-foreground">You vs the plan</h3>
      <p className={cn(
        'font-display text-2xl leading-tight mt-1',
        status === 'ahead' ? 'text-income' : status === 'behind' ? 'text-expense' : 'text-foreground',
      )}>
        {headline}
      </p>
      <p className="text-sm text-muted-foreground mt-1 tabular-nums">
        You owe {formatCurrency(actual)} · plan {formatCurrency(expected)}{detail && ` · ${detail}`}
      </p>
      <ProgressChart progress={progress} />
      <Why label="About this plan">
        <p>
          Started {dayLabel(progress.startedAt)} with {formatCurrency(progress.startTotal)} at {formatCurrency(progress.budget)}/mo, {STRATEGY_LABELS[progress.strategy] || 'your order'}, debt-free by {monthLabel(progress.finishPlanned)}. It updates by itself when your debts, extra payment or strategy change.
        </p>
        <button onClick={startOver} className="font-semibold text-primary hover:underline min-h-[32px]">Restart from today</button>
      </Why>
    </section>
  );
}

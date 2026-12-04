import { useEffect, useRef } from 'react';
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js';
import { DEBT_COLORS, formatCurrency } from '../utils/debtCalc.js';
import { useTheme } from '../hooks/useTheme.js';
import { chartTheme, withAlpha } from '../lib/chartTheme.js';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  CategoryScale,
  Filler,
  Tooltip,
  Legend
);

export function PayoffChart({ results, debts }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const { theme } = useTheme();

  useEffect(() => {
    if (!canvasRef.current || !results) return;

    const ct = chartTheme();
    // Start from today's balances, so every debt shows from what it is now (small ones are often
    // paid off within the first month and would otherwise never appear).
    const owed = debts.filter((d) => parseFloat(d.balance) > 0);
    const now = {
      date: 'Now',
      balances: Object.fromEntries(owed.map((d) => [d.id, parseFloat(d.balance) || 0])),
      totalBalance: owed.reduce((t, d) => t + (parseFloat(d.balance) || 0), 0),
    };
    const months = [now, ...results.months];
    // Sample up to 60 data points for performance (more than enough visual detail)
    const step = Math.max(1, Math.floor(months.length / 60));
    const sampled = months.filter((_, i) => i % step === 0 || i === months.length - 1);

    const labels = sampled.map((m) => m.date);

    // Build datasets: one line per debt + total
    const debtDatasets = owed.map((debt) => ({
      label: debt.name,
      data: sampled.map((m) => m.balances[debt.id] ?? 0),
      // Same colour as the debt's dot in the list.
      borderColor: DEBT_COLORS[debts.indexOf(debt) % DEBT_COLORS.length],
      backgroundColor: DEBT_COLORS[debts.indexOf(debt) % DEBT_COLORS.length] + '18',
      borderWidth: 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      fill: false,
      tension: 0.3,
    }));

    // Total balance line
    const totalDataset = {
      label: 'Total Balance',
      data: sampled.map((m) => m.totalBalance),
      borderColor: ct.foreground,
      backgroundColor: withAlpha(ct.foreground, 0.06),
      borderWidth: 2.5,
      pointRadius: 0,
      pointHoverRadius: 5,
      fill: true,
      tension: 0.3,
      borderDash: [],
    };

    const datasets = [totalDataset, ...debtDatasets];

    // Destroy previous chart
    if (chartRef.current) {
      chartRef.current.destroy();
    }

    chartRef.current = new Chart(canvasRef.current, {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        plugins: {
          legend: ct.legend,
          tooltip: {
            ...ct.tooltip,
            callbacks: {
              label: (ctx) => {
                const val = ctx.raw ?? 0;
                return ` ${ctx.dataset.label}: ${formatCurrency(val)}`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              ...ct.tick,
              maxTicksLimit: 10,
              maxRotation: 30,
            },
          },
          y: {
            grid: { color: ct.grid },
            border: { display: false },
            ticks: {
              ...ct.tick,
              callback: (v) => formatCurrency(v),
            },
            beginAtZero: true,
          },
        },
      },
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [results, debts, theme]);

  return (
    <div className="animate-fade-in">
      <div className="h-72 sm:h-80">
        <canvas ref={canvasRef} />
      </div>
      <p className="eyebrow text-center mt-3">
        Balance over time · Hover for details
      </p>
    </div>
  );
}

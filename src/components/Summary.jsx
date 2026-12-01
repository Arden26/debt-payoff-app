import { formatCurrency, formatMonths, STRATEGY_LABELS } from '../utils/debtCalc.js';
import { StatTile } from './ui/layout.jsx';

export function Summary({ results, totalDebt }) {
  const {
    payoffDate,
    payoffMonths,
    totalInterest,
    interestSaved,
    monthsSaved,
    strategy,
    minimumsOnlyNeverEnds,
    neverEnds,
  } = results;

  const totalPaid = totalDebt + totalInterest;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-3 animate-fade-in">
      <StatTile
        label="Debt-free"
        value={neverEnds ? 'Never' : payoffDate}
        sub={neverEnds ? 'payments don\'t cover the interest' : `${formatMonths(payoffMonths)} from now`}
        tone={neverEnds ? 'destructive' : 'primary'}
        colorValue={neverEnds}
      />
      <StatTile
        label="Total interest"
        value={formatCurrency(totalInterest)}
        sub={`Total paid ${formatCurrency(totalPaid)}`}
        tone="expense"
      />
      <StatTile
        label="Interest saved"
        value={minimumsOnlyNeverEnds ? '—' : formatCurrency(interestSaved)}
        sub={minimumsOnlyNeverEnds ? 'minimums alone never pay it off' : 'vs. minimum payments only'}
        tone="income"
        colorValue={!minimumsOnlyNeverEnds}
      />
      <StatTile
        label="Time saved"
        value={minimumsOnlyNeverEnds ? '—' : formatMonths(monthsSaved)}
        sub={`using ${STRATEGY_LABELS[strategy]}`}
        tone="income"
      />
    </div>
  );
}

import { useState } from 'react';
import { PageHeader } from '../ui/layout.jsx';
import { fmt } from '../../utils/formatters.js';
import { BREAKDOWNS, SPLIT_STEP, parseAmount, splitAmount } from '../../utils/splitCalc.js';
import { cn } from '../../lib/utils.js';
import { SPLIT_DOT as DOT } from './IncomePlan.jsx';

/**
 * Split calculator: type an amount and see how each budget breakdown shares it out.
 * Nothing is saved or logged; it's a quick calculation, apart from income and transactions.
 */
export function SplitView() {
  const [text, setText] = useState('');
  const amount = parseAmount(text);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Split calculator"
        subtitle={`Type any amount, like a paycheck, to see how each breakdown would share it out. Amounts are rounded down to $${SPLIT_STEP}. Nothing is saved.`}
      />

      <div className="card p-5">
        <label htmlFor="split-amount" className="eyebrow block mb-2">Amount to split</label>
        <div className="relative max-w-sm">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 font-display text-2xl text-muted-foreground pointer-events-none">$</span>
          <input
            id="split-amount"
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            placeholder="0.00"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
            className="w-full h-14 rounded-xl border border-input bg-background pl-9 pr-4 font-display text-3xl tabular-nums text-foreground placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
        {BREAKDOWNS.map((b) => {
          const { parts, leftover } = splitAmount(amount, b.shares);
          return (
            <section key={b.id} className="card p-5 flex flex-col gap-4" aria-label={`${b.label} breakdown`}>
              <h3 className="font-display text-lg leading-tight tracking-tight text-foreground">{b.label}</h3>

              <div className="flex h-2 rounded-full overflow-hidden bg-muted" aria-hidden="true">
                {parts.filter((p) => p.percent > 0).map((p) => (
                  <div key={p.id} className={DOT[p.tone]} style={{ width: `${p.percent}%` }} />
                ))}
              </div>

              <ul className="space-y-2.5">
                {parts.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-sm">
                    <span className={cn('w-2 h-2 rounded-full shrink-0', DOT[p.tone])} />
                    <span className="text-foreground min-w-0 truncate">{p.label}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{p.percent}%</span>
                    <span className={cn(
                      'ml-auto font-semibold tabular-nums',
                      p.percent === 0 ? 'text-muted-foreground' : 'text-foreground'
                    )}>
                      {fmt.currency(p.amount)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-auto pt-3 border-t border-border flex items-center gap-2 text-sm">
                <span className="w-2 h-2 rounded-full shrink-0 border border-muted-foreground/60" />
                <span className="text-muted-foreground">Not assigned (under ${SPLIT_STEP})</span>
                <span className="ml-auto tabular-nums text-muted-foreground">{fmt.currencyExact(leftover)}</span>
              </div>
            </section>
          );
        })}
      </div>

      <a href="#/afford" className="card p-5 flex items-center gap-3 hover:border-foreground/20 transition-colors">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Based on your income</div>
          <div className="font-display text-lg text-foreground">What you can afford</div>
          <p className="text-sm text-muted-foreground">Your month, a suggested budget from your own spending, and healthy debt.</p>
        </div>
        <span aria-hidden="true" className="text-muted-foreground">→</span>
      </a>
    </div>
  );
}

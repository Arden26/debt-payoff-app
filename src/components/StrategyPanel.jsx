import { useMemo } from 'react';
import { ArrowUp, ArrowDown, Check, Plus, AlertTriangle } from 'lucide-react';
import {
  STRATEGIES, STRATEGY_LABELS, STRATEGY_DESCRIPTIONS, formatCurrency, formatMonths,
} from '../utils/debtCalc.js';
import { compareStrategies, whatIfExtra, underwaterDebts } from '../utils/strategyCompare.js';
import { Button } from './ui/button.jsx';
import { cn } from '../lib/utils.js';

const ICONS = {
  [STRATEGIES.AVALANCHE]: '🏔️',
  [STRATEGIES.SNOWBALL]: '⛄',
  [STRATEGIES.HYBRID]: '⚡',
  [STRATEGIES.CUSTOM]: '✋',
};

/**
 * Pick how extra money is spread across debts. Every number here comes from the same
 * month-by-month simulation as the payoff chart, run once per strategy.
 */
export function StrategyPanel({ strategy, onChange, debts, monthlyBudget, onMoveDebt, onAddExtra }) {
  const comparison = useMemo(() => compareStrategies(debts, monthlyBudget), [debts, monthlyBudget]);
  const whatIf = useMemo(() => whatIfExtra(debts, monthlyBudget, strategy), [debts, monthlyBudget, strategy]);
  const underwater = useMemo(() => underwaterDebts(debts), [debts]);

  if (!comparison) {
    return (
      <p className="text-sm text-muted-foreground">
        Add a debt with a minimum payment to compare payoff strategies.
      </p>
    );
  }

  const { rows, allSame, recommendation, savedVsMinimums } = comparison;
  const current = rows.find((r) => r.strategy === strategy) ?? rows[0];
  const activeDebts = debts.filter((d) => parseFloat(d.balance) > 0);

  return (
    <div className="space-y-4">
      <Recommendation rec={recommendation} rows={rows} current={strategy} onChange={onChange} budget={monthlyBudget} />

      {/* ── Options ─────────────────────────────────────────────── */}
      <div role="radiogroup" aria-label="Payoff strategy" className="space-y-2">
        {rows.map((r) => {
          const selected = r.strategy === current.strategy;
          return (
            <div
              key={r.strategy}
              className={cn(
                'rounded-xl border transition-colors',
                selected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-foreground/25'
              )}
            >
              <button
                role="radio"
                aria-checked={selected}
                onClick={() => onChange(r.strategy)}
                className="w-full text-left p-3"
              >
                <div className="flex items-start gap-2.5">
                  <span className="text-lg leading-none mt-0.5" aria-hidden>{ICONS[r.strategy]}</span>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-foreground">{STRATEGY_LABELS[r.strategy]}</span>
                      {!allSame && r.cheapest && <Tag tone="income">Least interest</Tag>}
                      {!allSame && r.quickestWin && !r.cheapest && <Tag tone="primary">First win soonest</Tag>}
                    </div>
                    {selected && <p className="text-xs text-muted-foreground mt-0.5">{STRATEGY_DESCRIPTIONS[r.strategy]}</p>}
                  </div>
                  <span
                    className={cn(
                      'w-4 h-4 rounded-full border-2 shrink-0 mt-0.5 flex items-center justify-center',
                      selected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40'
                    )}
                  >
                    {selected && <Check className="w-2.5 h-2.5" strokeWidth={3.5} />}
                  </span>
                </div>

                <dl className="grid grid-cols-3 gap-2 mt-3 pl-8">
                  <Stat label="Debt-free" value={r.never ? 'Never' : r.payoffDate} warn={r.never} />
                  <Stat
                    label="Interest"
                    value={r.never ? '—' : formatCurrency(r.interest)}
                    sub={!allSame && r.extraInterest > 0 ? `+${formatCurrency(r.extraInterest)}` : null}
                  />
                  <Stat label="First win" value={r.firstWin ? r.firstWin.date : '—'} sub={r.firstWin?.name} />
                </dl>
                {selected && r.target && rows.length > 1 && (
                  <p className="pl-8 mt-2 text-xs text-muted-foreground">
                    Extra money goes to <b className="text-foreground font-semibold">{r.target}</b> first
                  </p>
                )}
              </button>

              {selected && r.strategy === STRATEGIES.CUSTOM && onMoveDebt && (
                <CustomOrder debts={activeDebts} onMove={onMoveDebt} />
              )}
            </div>
          );
        })}
      </div>

      {/* ── vs minimums only ────────────────────────────────────── */}
      {savedVsMinimums.minimumsNeverEnd && !current.never ? (
        <p className="text-xs text-muted-foreground px-1">
          Paying only the minimums, you&apos;d <b className="text-foreground">never</b> be debt-free. This plan gets you there by{' '}
          <b className="text-income">{current.payoffDate}</b>.
        </p>
      ) : savedVsMinimums.interest > 0 && !current.never && (
        <p className="text-xs text-muted-foreground px-1">
          Compared with paying only each minimum, this plan saves{' '}
          <b className="text-income">{formatCurrency(savedVsMinimums.interest)}</b>
          {savedVsMinimums.months > 0 && <> and gets you out <b className="text-foreground">{formatMonths(savedVsMinimums.months)} sooner</b></>}.
        </p>
      )}

      {/* ── What if you paid more? ──────────────────────────────── */}
      {whatIf.length > 0 && (
        <div className="space-y-2">
          <h3 className="eyebrow px-1">What if you paid more?</h3>
          <div className="grid grid-cols-3 gap-2">
            {whatIf.map((w) => (
              <div key={w.extra} className="rounded-xl border border-border bg-card p-2.5 flex flex-col gap-1">
                <div className="font-display text-lg leading-none text-foreground">+{formatCurrency(w.extra)}<span className="text-xs font-sans text-muted-foreground">/mo</span></div>
                <div className="text-xs text-muted-foreground leading-snug">
                  {w.never ? 'Still not enough' : (
                    <>
                      Debt-free <b className="text-foreground">{w.payoffDate}</b>
                      {w.monthsSaved > 0 && <><br />{formatMonths(w.monthsSaved)} sooner</>}
                      {w.interestSaved > 0 && <><br /><span className="text-income">saves {formatCurrency(w.interestSaved)}</span></>}
                    </>
                  )}
                </div>
                {onAddExtra && (
                  <button
                    onClick={() => onAddExtra(w.extra)}
                    className="mt-auto pt-1 text-xs font-semibold text-primary hover:underline flex items-center gap-0.5 self-start"
                  >
                    <Plus className="w-3 h-3" /> Add to plan
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Minimums that don't cover interest ──────────────────── */}
      {underwater.map((d) => (
        <div key={d.id} className="needs-you rounded-xl border p-3 flex gap-2.5">
          <AlertTriangle className="w-4 h-4 text-attention shrink-0 mt-0.5" />
          <p className="text-xs text-muted-foreground">
            <b className="text-foreground">{d.name}</b>: the {formatCurrency(d.minPayment)} minimum barely covers about{' '}
            {formatCurrency(d.monthlyInterest)} of interest a month, so on minimums alone the balance won&apos;t go down.
            Make sure extra money reaches it, or ask the lender about a lower rate.
          </p>
        </div>
      ))}
    </div>
  );
}

function Recommendation({ rec, rows, current, onChange, budget }) {
  const by = Object.fromEntries(rows.map((r) => [r.strategy, r]));
  let text;
  if (rec.kind === 'never') {
    text = <>At {formatCurrency(budget)}/mo toward debt, the balances grow faster than they shrink. Add an extra payment below to get on a path to debt-free.</>;
  } else if (rec.kind === 'same') {
    const r = rows[0];
    text = rows.length > 1
      ? <>Every strategy works out the same for your debts: debt-free <b>{r.payoffDate}</b> with {formatCurrency(r.interest)} in interest. Pick whichever you like.</>
      : <>You&apos;ll be debt-free <b>{r.payoffDate}</b>, paying {formatCurrency(r.interest)} in interest.</>;
  } else if (rec.kind === 'avalanche') {
    text = (
      <>
        <b>Avalanche</b> saves you <b className="text-income">{formatCurrency(rec.interestGap)}</b> compared with Snowball.
        {rec.winGap > 0 && <> Snowball would clear {rec.snowFirst} {formatMonths(rec.winGap)} sooner, which helps if quick wins keep you going.</>}
      </>
    );
  } else {
    text = (
      <>
        <b>Snowball</b> costs only {formatCurrency(rec.interestGap)} more than Avalanche and clears {rec.snowFirst}{' '}
        <b>{formatMonths(rec.winGap)} sooner</b>. That early win is nearly free.
      </>
    );
  }

  const suggest = rec.strategy && rec.kind !== 'same' && rec.strategy !== current && by[rec.strategy];
  return (
    <div className="rounded-xl bg-muted/60 p-3.5 space-y-2.5">
      <div className="eyebrow">Our take</div>
      <p className="text-sm text-foreground leading-relaxed">{text}</p>
      {suggest && (
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onChange(rec.strategy)}>
          Use {STRATEGY_LABELS[rec.strategy]}
        </Button>
      )}
    </div>
  );
}

function CustomOrder({ debts, onMove }) {
  return (
    <div className="border-t border-border px-3 pb-3 pt-2.5 space-y-1.5">
      <p className="text-xs text-muted-foreground">Extra money goes down this list, top first:</p>
      {debts.map((d, i) => (
        <div key={d.id} className="flex items-center gap-2 rounded-lg bg-background/60 border border-border px-2.5 py-1.5">
          <span className="font-mono text-xs text-primary w-4">{i + 1}</span>
          <span className="flex-1 min-w-0 text-sm text-foreground truncate">{d.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{formatCurrency(parseFloat(d.balance))} · {d.apr}%</span>
          <button
            onClick={() => onMove(d.id, 'up')}
            disabled={i === 0}
            aria-label={`Move ${d.name} up`}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onMove(d.id, 'down')}
            disabled={i === debts.length - 1}
            aria-label={`Move ${d.name} down`}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, sub, warn }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={cn('text-xs font-semibold tabular-nums truncate', warn ? 'text-destructive' : 'text-foreground')}>{value}</dd>
      {sub && <dd className="text-[10.5px] text-muted-foreground truncate">{sub}</dd>}
    </div>
  );
}

function Tag({ tone, children }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-wider',
        tone === 'income' ? 'bg-income/15 text-income' : 'bg-primary/15 text-primary'
      )}
    >
      {children}
    </span>
  );
}

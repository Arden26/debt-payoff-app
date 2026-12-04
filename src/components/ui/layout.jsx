import { ArrowRight } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { useTheme } from '../../hooks/useTheme.js';
import { CountUpText } from './CountUp.jsx';

/**
 * Shared page and card building blocks, so every screen lines up the same way on a phone,
 * a tablet and a laptop.
 */

/** Page title row: serif title, optional subtitle, actions that wrap under it on narrow screens. */
export function PageHeader({ title, subtitle, actions, className }) {
  return (
    <header className={cn('page-band flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0">
        <h1 className="font-display text-3xl lg:text-4xl font-normal tracking-tight text-foreground">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

const TONES = {
  income: 'bg-income',
  expense: 'bg-expense',
  attention: 'bg-attention',
  primary: 'bg-primary',
  destructive: 'bg-destructive',
  muted: 'bg-muted-foreground/40',
};

const VALUE_TONES = {
  income: 'text-income',
  expense: 'text-expense',
  attention: 'text-attention',
  destructive: 'text-destructive',
};

/**
 * A single number with a label: the dot shows what the number means (money in, money out,
 * needs attention…). `colorValue` also tints the number itself.
 */
export function StatTile({ label, value, sub, tone = 'muted', colorValue = false, onClick, className }) {
  const Comp = onClick ? 'button' : 'div';
  const { layout } = useTheme();
  return (
    <Comp
      onClick={onClick}
      className={cn(
        'stat-tile [container-type:inline-size] text-left rounded-xl border border-border bg-card/80 px-3.5 py-3 sm:px-4 sm:py-4 min-w-0 shadow-sm transition-colors',
        onClick && 'hover:border-foreground/20 active:scale-[0.99]',
        className
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', TONES[tone] ?? TONES.muted)} />
        <span className="eyebrow !text-[9.5px] truncate">{label}</span>
      </div>
      <div
        className={cn(
          'font-display text-xl sm:[font-size:clamp(1.05rem,19cqi,1.5rem)] leading-tight mt-2 tabular-nums truncate',
          colorValue ? VALUE_TONES[tone] ?? 'text-foreground' : 'text-foreground'
        )}
      >
        {layout !== 'classic' ? <CountUpText text={value} /> : value}
      </div>
      {sub && <div className="text-[11px] text-muted-foreground truncate mt-0.5">{sub}</div>}
    </Comp>
  );
}

/** Eyebrow + title (+ optional action link) for the top of a card or section. */
export function CardHead({ eyebrow, title, action, onAction, className }) {
  return (
    <div className={cn('flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        {title && <h3 className="font-display text-lg leading-tight tracking-tight text-foreground mt-0.5">{title}</h3>}
      </div>
      {action && (
        <button
          onClick={onAction}
          className="text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-0.5 shrink-0 transition-colors mt-0.5"
        >
          {action} <ArrowRight className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

/** Month stepper used by Activity and Budget. */
export function MonthStepper({ label, onPrev, onNext, className }) {
  return (
    <div className={cn('seg inline-flex items-center rounded-full border border-border bg-card/70', className)}>
      <button onClick={onPrev} aria-label="Previous month" className="px-3 py-1.5 text-muted-foreground hover:text-foreground">←</button>
      <span className="text-sm font-semibold text-foreground min-w-[7.5rem] text-center tabular-nums">{label}</span>
      <button onClick={onNext} aria-label="Next month" className="px-3 py-1.5 text-muted-foreground hover:text-foreground">→</button>
    </div>
  );
}

import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme.js';
import { cn } from '../../lib/utils.js';

/** The mark: one circle, half money-in (sage) and half money-out (peach), balanced on a gold point. */
export function BrandMark({ className }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('w-7 h-7 shrink-0', className)}>
      <path d="M16 5a11 11 0 0 0 0 22z" fill="rgb(var(--sage-500))" />
      <path d="M16 5a11 11 0 0 1 0 22z" fill="rgb(var(--peach-400))" />
      <circle cx="16" cy="16" r="2.8" fill="rgb(var(--gold-500))" />
    </svg>
  );
}

export function Brand({ className, sub }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <BrandMark />
      <div className="leading-none">
        <div className="font-display text-[19px] tracking-tight text-foreground">
          Finance<span className="font-hand text-[22px] text-peach-500 ml-0.5">OS</span>
        </div>
        {sub && <div className="eyebrow !text-[9px] mt-1">{sub}</div>}
      </div>
    </div>
  );
}

export function ThemeToggle({ className, ...props }) {
  const { resolved, toggle } = useTheme();
  const next = resolved === 'dark' ? 'light' : 'dark';
  return (
    <button
      onClick={toggle}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      {...props}
      className={cn(
        'w-9 h-9 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors',
        className
      )}
    >
      {resolved === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
    </button>
  );
}

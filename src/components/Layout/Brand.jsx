import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme.js';
import { cn } from '../../lib/utils.js';
import { useId } from 'react';
import { markSvg, ICON_GRID } from '../../brand/mark.js';

/** The mark: Rise, a climbing line of light on an indigo tile (see src/brand/mark.js). Same in every style. */
export function BrandMark({ className }) {
  // ids must be unique per mark, or a hidden copy (e.g. the phone header on desktop) breaks the gradients
  const id = `fm${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`} aria-hidden="true" className={cn('brand-mark w-7 h-7 shrink-0', className)}>
      <g dangerouslySetInnerHTML={{ __html: markSvg({ id }) }} />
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

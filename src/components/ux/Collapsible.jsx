import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils.js';

/**
 * A long card section that stays folded until asked. The closed card still says where things
 * stand (`value`), so nobody has to open it just to check.
 */
export function Collapsible({ eyebrow, title, value, tone, children, defaultOpen = false, className = '', ...rest }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section {...rest} className={cn('card p-4 md:p-5 min-w-0', className)}>
      <h3>
        <button type="button" className="ux-fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="min-w-0">
            {eyebrow && <small>{eyebrow}</small>}
            <b>{title}</b>
            {value && <span className={cn('text-xs', tone === 'bad' ? 'text-expense' : 'text-muted-foreground')}>{value}</span>}
          </span>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </h3>
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}

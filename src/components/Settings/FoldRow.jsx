import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils.js';

/**
 * A row that opens a long Settings section. Closed when the page opens; the closed row still says
 * what's set (`value`), so nobody has to open it to check.
 */
export function FoldRow({ title, value, children, className = '', defaultOpen = false }) {
  const [picked, setOpen] = useState(null); // null until tapped: follows defaultOpen
  const open = picked ?? defaultOpen;
  const panel = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <h3><button type="button" className="ux-fold" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)}>
        <span className="min-w-0">
          <span className="text-sm font-semibold text-foreground">{title}</span>
          <span className="text-xs text-muted-foreground truncate">{value}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button></h3>
      {open && <div id={panel} className="mt-3 space-y-4">{children}</div>}
    </div>
  );
}

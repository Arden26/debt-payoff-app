import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

/** A card section that stays folded until asked, for reading-only content. */
export function Collapsible({ eyebrow, title, children, defaultOpen = false, className = '' }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`card p-4 md:p-5 min-w-0 ${className}`}>
      <button type="button" className="ux-fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span>{eyebrow && <small>{eyebrow}</small>}<b>{title}</b></span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}

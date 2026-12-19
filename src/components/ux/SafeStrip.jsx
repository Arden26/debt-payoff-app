import { ChevronRight } from 'lucide-react';
import { money } from '../../aura/model.js';

/**
 * Safe to spend, pinned right under Today's headline in every style: it is the number you can
 * act on, so it shouldn't sit halfway down the page under the month total.
 */
export function SafeStrip({ model, go, className = '' }) {
  const { safe } = model;
  if (!safe || safe.status === 'none') return null;
  const day = safe.payday
    ? new Date(`${safe.payday.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' })
    : null;
  return (
    <button type="button" className={`ux-safe is-${safe.status} ${className}`} onClick={() => go('plan')}>
      <span className="ux-safe-l"><small>{safe.label}</small><b>{money(safe.perDay)}<em> a day</em></b></span>
      <span className="ux-safe-r">{day ? `until payday, ${day}` : `for the next ${safe.days} day${safe.days === 1 ? '' : 's'}`}</span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

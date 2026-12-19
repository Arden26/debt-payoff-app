import { useEffect } from 'react';
import { useSwipeToClose } from '../lib/native.js';
import {
  Sun, List, PieChart, Flag, PiggyBank, CalendarClock, Banknote, RefreshCw, Scale, Divide, Settings2, CalendarCheck, CalendarRange, ChevronRight, X,
} from 'lucide-react';

/** The pages, shared by the styles that bring their own frame (Tide, Envelope). */
export const TABS = [
  { id: 'dashboard', label: 'Today', Icon: Sun },
  { id: 'transactions', label: 'Activity', Icon: List },
  { id: 'budget', label: 'Budget', Icon: PieChart },
  { id: 'debt', label: 'Debt', Icon: Flag },
];
export const MORE = [
  { id: 'savings', label: 'Savings goals', short: 'Savings', desc: 'What you’re putting aside', Icon: PiggyBank },
  { id: 'income', label: 'Money coming in', short: 'Coming in', desc: 'Paydays and money you’re expecting', Icon: Banknote },
  { id: 'planned', label: 'Planned expenses', short: 'Planned', desc: 'Coming up: save for it, or do it when money is spare', Icon: CalendarClock },
  { id: 'subscriptions', label: 'Recurring', short: 'Recurring', desc: 'Bills and subscriptions', Icon: RefreshCw },
  { id: 'plan', label: 'Your plan', short: 'Plan', desc: 'What you can afford, healthy debt, AI coach', Icon: Scale },
  { id: 'split', label: 'Split calculator', short: 'Split', desc: 'Divide a paycheck', Icon: Divide },
  { id: 'checkin', label: 'Weekly check-in', short: 'Check-in', desc: 'Five minutes: review, confirm, progress', Icon: CalendarCheck },
  { id: 'recap', label: 'Monthly recap', short: 'Recap', desc: 'Balances vs your bank, and how the month went', Icon: CalendarRange },
  { id: 'settings', label: 'Settings', short: 'Settings', desc: 'Look, reminders, bank, backup', Icon: Settings2 },
];
export const SYNC = { connected: 'Synced', connecting: 'Syncing', too_large: 'Not saved', server_error: 'Server unavailable' };

/** A bottom sheet listing the pages that don't fit in the tab bar. Styled by the --ad-* variables. */
export function MoreSheet({ page, onGo, onClose }) {
  const sheetRef = useSwipeToClose(onClose);
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return (
    <div className="au mr-scrim" onClick={onClose}>
      <div ref={sheetRef} className="mr-sheet" role="dialog" aria-label="More pages" onClick={(e) => e.stopPropagation()}>
        <div className="mr-head"><span>More</span><button onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        {MORE.map(({ id, label, desc, Icon }) => (
          <button key={id} className={`mr-item${page === id ? ' is-on' : ''}`} onClick={() => onGo(id)}>
            <span className="mr-ico"><Icon size={18} /></span>
            <span className="mr-text"><b>{label}</b><small>{desc}</small></span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}

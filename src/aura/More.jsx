import { useEffect } from 'react';
import { useSwipeToClose } from '../lib/native.js';
import {
  Sun, List, Receipt, Scale, Flag, PiggyBank, CalendarClock, Banknote, RefreshCw, PieChart, Divide, Settings2, CalendarCheck, CalendarRange, X,
} from 'lucide-react';

/**
 * Where every page lives, for both styles. Five tabs; a tab with several pages shows a switch
 * at the top of them (PageSwitch). What belongs to no tab is a big tile behind the top button.
 * Page ids are the addresses (#/plan …), so moving a page here never breaks a link.
 */
export const TABS = [
  { id: 'today', label: 'Today', Icon: Sun, pages: [{ id: 'dashboard', label: 'Today', Icon: Sun }] },
  { id: 'activity', label: 'Activity', Icon: List, pages: [{ id: 'transactions', label: 'Activity', Icon: List }] },
  {
    id: 'bills', label: 'Bills', Icon: Receipt,
    pages: [
      { id: 'subscriptions', label: 'Recurring', Icon: RefreshCw },
      { id: 'planned', label: 'Planned', Icon: CalendarClock },
      { id: 'income', label: 'Coming in', Icon: Banknote },
    ],
  },
  {
    id: 'planning', label: 'Plan', Icon: Scale,
    pages: [
      { id: 'plan', label: 'Your plan', Icon: Scale },
      { id: 'budget', label: 'Budget', Icon: PieChart },
      { id: 'split', label: 'Split', Icon: Divide },
    ],
  },
  {
    id: 'debts', label: 'Debt', Icon: Flag,
    pages: [
      { id: 'debt', label: 'Debt', Icon: Flag },
      { id: 'savings', label: 'Savings & cash', Icon: PiggyBank },
    ],
  },
];
export const TILES = [
  { id: 'settings', label: 'Settings', Icon: Settings2 },
  { id: 'checkin', label: 'Check-in', Icon: CalendarCheck },
  { id: 'recap', label: 'Recap', Icon: CalendarRange },
];
/** Pages reached by tapping a tab or its switch. */
export const TAB_PAGES = TABS.flatMap((t) => t.pages.map((p) => p.id));
export const tabOf = (page) => TABS.find((t) => t.pages.some((p) => p.id === page));
export const inTiles = (page) => page === 'admin' || TILES.some((t) => t.id === page);

// The page each tab was last on, so coming back to a tab returns you there.
const last = {};
export const tabTarget = (tab) => last[tab.id] ?? tab.pages[0].id;
export function useRememberPage(page) {
  useEffect(() => {
    const tab = tabOf(page);
    if (tab) last[tab.id] = page;
  }, [page]);
}

export const SYNC = { connected: 'Synced', connecting: 'Syncing', too_large: 'Not saved', server_error: 'Server unavailable' };

/** The switch between the pages that share a tab. */
export function PageSwitch({ page, onGo }) {
  const tab = tabOf(page);
  if (!tab || tab.pages.length < 2) return null;
  return (
    <nav className="page-switch flex gap-1 p-1 mb-4 rounded-full bg-muted max-w-md mx-auto" aria-label={`${tab.label} pages`}>
      {tab.pages.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-current={p.id === page ? 'page' : undefined}
          onClick={() => onGo(p.id)}
          className={`flex-1 min-w-0 min-h-[38px] px-1 rounded-full text-[13px] whitespace-nowrap ${p.id === page ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground'}`}
        >
          {p.label}
        </button>
      ))}
    </nav>
  );
}

/** The big tiles for the pages that belong to no tab. */
export function Tiles({ page, onGo }) {
  return (
    <div className="grid grid-cols-3 gap-2 p-1">
      {TILES.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          aria-current={page === id ? 'page' : undefined}
          onClick={() => onGo(id)}
          className={`flex flex-col items-center justify-center gap-2.5 min-h-[96px] rounded-[22px] text-[15px] font-semibold ${page === id ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'}`}
        >
          <Icon size={24} />
          {label}
        </button>
      ))}
    </div>
  );
}

/** Pulse's bottom sheet of tiles (Aura draws its own frame around the same tiles). */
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
        <Tiles page={page} onGo={onGo} />
      </div>
    </div>
  );
}

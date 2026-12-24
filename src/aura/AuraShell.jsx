import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Plus, MoreHorizontal, PiggyBank, CalendarClock, Banknote, RefreshCw, Scale, Divide, Settings2, CalendarCheck, CalendarRange, Sun, Moon, ChevronRight, X,
} from 'lucide-react';
import { BrandMark } from '../components/Layout/Brand.jsx';
import { useTheme } from '../hooks/useTheme.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { useSwipeToClose } from '../lib/native.js';
import { AskButton } from '../components/AI/Assistant.jsx';
import { HolidayLayer, HolidayBadge } from '../holidays/HolidayLayer.jsx';
import './aura.css';
import './sheet.css';
import './aura-app.css';

/**
 * The frame every page sits in when the style is Aura: a bar of pages (floating at the bottom
 * on a phone, across the top on a wide screen), "More" for the rest, and the add button.
 */

const TABS = [
  { id: 'dashboard', label: 'Today' },
  { id: 'transactions', label: 'Activity' },
  { id: 'budget', label: 'Budget' },
  { id: 'debt', label: 'Debt' },
];
const MORE = [
  { id: 'savings', label: 'Savings goals', desc: 'What you’re putting aside', Icon: PiggyBank },
  { id: 'income', label: 'Money coming in', desc: 'Paydays and money you’re expecting', Icon: Banknote },
  { id: 'planned', label: 'Planned expenses', desc: 'Coming up: save for it, or do it when money is spare', Icon: CalendarClock },
  { id: 'subscriptions', label: 'Recurring', desc: 'Bills and subscriptions', Icon: RefreshCw },
  { id: 'plan', label: 'Your plan', desc: 'What you can afford, healthy debt, AI coach', Icon: Scale },
  { id: 'split', label: 'Split calculator', desc: 'Divide a paycheck', Icon: Divide },
  { id: 'checkin', label: 'Weekly check-in', short: 'Check-in', desc: 'Five minutes: review, confirm, progress', Icon: CalendarCheck },
  { id: 'recap', label: 'Monthly recap', short: 'Recap', desc: 'Balances vs your bank, and how the month went', Icon: CalendarRange },
  { id: 'settings', label: 'Settings', desc: 'Look, reminders, bank, backup', Icon: Settings2 },
];
const SYNC = { connected: 'Synced', connecting: 'Syncing', too_large: 'Not saved', server_error: 'Server unavailable' };

export function AuraShell({ page, onNavigate, onAdd, tone = 'ok', children }) {
  const { resolved, toggle } = useTheme();
  const { dbStatus } = useFinance();
  const [more, setMore] = useState(false);
  const tabsRef = useRef(null);
  const [ink, setInk] = useState(null);
  const inMore = MORE.some((m) => m.id === page);
  const moreRef = useSwipeToClose(() => setMore(false), { enabled: more });

  // The highlight slides to the current tab, whatever its width.
  useLayoutEffect(() => {
    const measure = () => {
      const el = tabsRef.current?.querySelector('[aria-current="page"]');
      setInk(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.ready.then(measure);
    return () => window.removeEventListener('resize', measure);
  }, [page]);

  useEffect(() => {
    if (!more) return undefined;
    const on = (e) => e.key === 'Escape' && setMore(false);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [more]);

  const go = (id) => { setMore(false); onNavigate(id); };

  return (
    <div className="au-app" data-tone={tone}>
      <div className="au-ambient" aria-hidden="true"><i /><i /></div>
      <HolidayLayer />

      <header className="au au-head">
        <button className="au-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today">
          <BrandMark className="au-mark" />FinanceOS
        </button>
        <HolidayBadge />
        <span className="au-sync" data-status={dbStatus} title={SYNC[dbStatus] ?? 'Offline'} aria-label={`Sync: ${SYNC[dbStatus] ?? 'Offline'}`} />
        <AskButton className="au-icon-btn au-ask" size={17} />
        <button className="au-icon-btn" onClick={toggle} aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}>
          {resolved === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>

      <div className="au au-top">
        <nav className="au-tabs" aria-label="Pages" ref={tabsRef}>
          <span className="au-tabs-ink" aria-hidden="true" style={ink ? { transform: `translateX(${ink.left}px)`, width: ink.width, opacity: 1 } : { opacity: 0 }} />
          {TABS.map(({ id, label }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>
          ))}
          <button className="au-more-desk" aria-label="More pages" aria-current={inMore ? 'page' : undefined} aria-expanded={more} onClick={() => setMore((v) => !v)}>
            <span className="au-more-lbl">{inMore ? MORE.find((m) => m.id === page).label.replace(' goals', '').replace('Your plan', 'Plan').replace(' calculator', '').replace('Weekly check-in', 'Check-in').replace('Monthly recap', 'Recap') : 'More'}</span>
            <MoreHorizontal className="au-more-dots" size={20} />
          </button>
        </nav>
        <button className="au-add" onClick={onAdd} aria-label="Add transaction"><Plus size={20} strokeWidth={2.2} /><span>Add</span></button>
      </div>

      {more && (
        <div className="au au-more-scrim" onClick={() => setMore(false)}>
          <div ref={moreRef} className="au-more" role="dialog" aria-label="More pages" onClick={(e) => e.stopPropagation()}>
            <div className="au-more-head"><span>More</span><button onClick={() => setMore(false)} aria-label="Close"><X size={18} /></button></div>
            {MORE.map(({ id, label, desc, Icon }) => (
              <button key={id} className={page === id ? 'is-on' : ''} onClick={() => go(id)}>
                <span className="au-more-ico"><Icon size={18} /></span>
                <span className="au-more-text"><b>{label}</b><small>{desc}</small></span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </div>
      )}

      <main className="au-main">{children}</main>
    </div>
  );
}

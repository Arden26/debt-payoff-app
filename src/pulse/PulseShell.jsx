import { useState } from 'react';
import { Plus, LayoutGrid, Sun, Moon } from 'lucide-react';
import { useTheme } from '../hooks/useTheme.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { AskButton } from '../components/AI/Assistant.jsx';
import { BrandMark } from '../components/Layout/Brand.jsx';
import { HolidayLayer, HolidayBadge } from '../holidays/HolidayLayer.jsx';
import { useScrolled } from '../aura/common.jsx';
import { TABS, MORE, SYNC, MoreSheet } from '../aura/More.jsx';
import '../aura/sheet.css';
import './pulse.css';
import './pulse-app.css';

/**
 * The frame every page sits in when the style is Pulse: a quiet top bar with the Rise mark,
 * a floating tab capsule whose highlight slides from tab to tab, and a round add button.
 * On a wide screen, a slim white sidebar with the same sliding highlight.
 */
export function PulseShell({ page, onNavigate, onAdd, children }) {
  const { resolved, toggle } = useTheme();
  const { dbStatus } = useFinance();
  const [more, setMore] = useState(false);
  const scrolled = useScrolled(16);
  const all = [...TABS, ...MORE];
  const here = all.find((p) => p.id === page) ?? (page === 'admin' ? { id: 'admin', label: 'Admin' } : TABS[0]);
  const inMore = MORE.some((m) => m.id === page) || page === 'admin';
  const tabIndex = inMore ? TABS.length : TABS.findIndex((t) => t.id === page);
  const go = (id) => { setMore(false); onNavigate(id); };
  const sync = <span className="ps-sync" data-status={dbStatus} title={SYNC[dbStatus] ?? 'Offline'} aria-label={`Sync: ${SYNC[dbStatus] ?? 'Offline'}`} />;
  const mode = (
    <button className="ps-icon-btn" onClick={toggle} aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}>
      {resolved === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );

  const ask = <AskButton className="ps-icon-btn ps-ask" />;

  return (
    <div className="ps-app">
      <div className="ps-glow" aria-hidden="true"><i /><i /><i /></div>
      <HolidayLayer />

      <aside className="au ps ps-side">
        <button className="ps-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today">
          <BrandMark className="ps-mark" />FinanceOS
        </button>
        <nav aria-label="Pages">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={18} />{label}</button>
          ))}
          <hr />
          {MORE.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id || (id === 'settings' && page === 'admin') ? 'page' : undefined} onClick={() => go(id)}><Icon size={18} />{label}</button>
          ))}
        </nav>
        <div className="ps-side-foot">{sync}<span>{SYNC[dbStatus] ?? 'Offline'}</span><HolidayBadge />{ask}{mode}</div>
        <button className="ps-side-add" onClick={onAdd}><Plus size={18} strokeWidth={2.6} />Add transaction</button>
      </aside>

      <div className="ps-main">
        <header className={`au ps ps-top${scrolled ? ' is-scrolled' : ''}`}>
          <button className="ps-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today"><BrandMark className="ps-mark" /></button>
          <span className="ps-top-title">{here.short ?? here.label}</span>
          <HolidayBadge className="ps-hol" />{sync}{ask}{mode}
        </header>
        <main className="ps-page">{children}</main>
      </div>

      <div className="au ps ps-dock">
        <nav className="ps-tabs" aria-label="Pages" style={{ '--i': tabIndex }}>
          {tabIndex >= 0 && <span className="ps-tab-ind" aria-hidden="true" />}
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={20} /><span>{label}</span></button>
          ))}
          <button aria-current={inMore ? 'page' : undefined} aria-expanded={more} aria-label="More pages" onClick={() => setMore(true)}><LayoutGrid size={20} /><span>More</span></button>
        </nav>
        <button className="ps-fab" onClick={onAdd} aria-label="Add transaction"><Plus size={24} strokeWidth={2.4} /></button>
      </div>

      {more && <MoreSheet page={page} onGo={go} onClose={() => setMore(false)} />}
    </div>
  );
}

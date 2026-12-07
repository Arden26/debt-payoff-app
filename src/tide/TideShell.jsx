import { useState } from 'react';
import { Plus, MoreHorizontal, Sun, Moon } from 'lucide-react';
import { useTheme } from '../hooks/useTheme.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { AskButton } from '../components/AI/Assistant.jsx';
import { useScrolled } from '../aura/common.jsx';
import { TABS, MORE, SYNC, MoreSheet } from '../aura/More.jsx';
import '../aura/sheet.css';
import './tide.css';
import './tide-app.css';

/**
 * The frame every page sits in when the style is Tide: drifting water light behind glass,
 * a tab capsule and a round add button on a phone, a glass sidebar on a wide screen.
 */
export function TideShell({ page, onNavigate, onAdd, status = 'ok', children }) {
  const { resolved, toggle } = useTheme();
  const { dbStatus } = useFinance();
  const [more, setMore] = useState(false);
  const scrolled = useScrolled(44);
  const all = [...TABS, ...MORE];
  const here = all.find((p) => p.id === page) ?? (page === 'admin' ? { id: 'admin', label: 'Admin' } : TABS[0]);
  // The admin panel lives under Settings, so Settings' place in More stays lit.
  const inMore = MORE.some((m) => m.id === page) || page === 'admin';
  const go = (id) => { setMore(false); onNavigate(id); };
  const sync = <span className="td-sync" data-status={dbStatus} title={SYNC[dbStatus] ?? 'Offline'} aria-label={`Sync: ${SYNC[dbStatus] ?? 'Offline'}`} />;
  const mode = (
    <button className="td-icon-btn" onClick={toggle} aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}>
      {resolved === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );

  const ask = <AskButton className="td-icon-btn td-ask" />;

  return (
    <div className="td-app" data-status={status}>
      <div className="td-sky" aria-hidden="true"><i /><i /><i /></div>

      <aside className="au td td-side">
        <div className="td-side-top">
          <button className="td-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today"><span className="td-brand-drop" />FinanceOS</button>
          {sync}{ask}{mode}
        </div>
        <nav aria-label="Pages">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={18} />{label}</button>
          ))}
          <hr />
          {MORE.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={18} />{label}</button>
          ))}
        </nav>
        <button className="td-side-add" onClick={onAdd}><Plus size={18} strokeWidth={2.6} />Add transaction</button>
      </aside>

      <div className="td-main">
        <header className={`au td td-nav${scrolled ? ' is-scrolled' : ''}`}>
          <button className="td-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today"><span className="td-brand-drop" /></button>
          <span className="td-nav-title">{here.short ?? here.label}</span>
          {sync}{ask}{mode}
        </header>
        <main className="td-page">{children}</main>
      </div>

      <div className="au td td-dock">
        <nav className="td-tabs" aria-label="Pages">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}><Icon size={21} /><span>{label}</span></button>
          ))}
          <button aria-current={inMore ? 'page' : undefined} aria-expanded={more} aria-label="More pages" onClick={() => setMore(true)}><MoreHorizontal size={21} /><span>More</span></button>
        </nav>
        <button className="td-fab" onClick={onAdd} aria-label="Add transaction"><Plus size={26} strokeWidth={2.4} /></button>
      </div>

      {more && <MoreSheet page={page} onGo={go} onClose={() => setMore(false)} />}
    </div>
  );
}

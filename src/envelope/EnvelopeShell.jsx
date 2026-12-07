import { useState } from 'react';
import { Plus, MoreHorizontal, Sun, Moon } from 'lucide-react';
import { useTheme } from '../hooks/useTheme.js';
import { useFinance } from '../context/FinanceContext.jsx';
import { AskButton } from '../components/AI/Assistant.jsx';
import { TABS, MORE, SYNC, MoreSheet } from '../aura/More.jsx';
import '../aura/sheet.css';
import './envelope.css';
import './envelope-app.css';

/**
 * The frame every page sits in when the style is Envelope: a dark rail of pages with a
 * press-down add button (along the bottom on a phone, down the left on a wide screen).
 */
export function EnvelopeShell({ page, onNavigate, onAdd, children }) {
  const { resolved, toggle } = useTheme();
  const { dbStatus } = useFinance();
  const [more, setMore] = useState(false);
  const inMore = MORE.some((m) => m.id === page);
  const go = (id) => { setMore(false); onNavigate(id); };
  const sync = <span className="ev-sync" data-status={dbStatus} title={SYNC[dbStatus] ?? 'Offline'} aria-label={`Sync: ${SYNC[dbStatus] ?? 'Offline'}`} />;
  const mode = (
    <button className="ev-icon-btn" onClick={toggle} aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}>
      {resolved === 'dark' ? <Sun size={19} strokeWidth={2.3} /> : <Moon size={19} strokeWidth={2.3} />}
    </button>
  );
  const moreBtn = (
    <button className={`ev-more-btn${inMore ? ' is-on' : ''}`} onClick={() => setMore(true)} aria-label="More pages" aria-expanded={more} aria-current={inMore ? 'page' : undefined}>
      <MoreHorizontal size={22} strokeWidth={2.4} /><span>More</span>
    </button>
  );

  const ask = <AskButton className="ev-icon-btn ev-ask" size={19} />;

  return (
    <div className="ev-app">
      <header className="au ev-head">
        <button className="ev-brand" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today"><span className="ev-logo"><span /></span><b>FinanceOS</b></button>
        {sync}{ask}{mode}{moreBtn}
      </header>

      <div className="au ev-rail-wrap">
        <nav className="ev-rail" aria-label="Pages">
          <button className="ev-logo" onClick={() => go('dashboard')} aria-label="FinanceOS, go to Today"><span /></button>
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} className="ev-tab" aria-current={page === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon size={22} strokeWidth={2.2} /><span>{label}</span>
            </button>
          ))}
          {moreBtn}
          <span className="ev-rail-end">{sync}{ask}{mode}</span>
          <button className="ev-add" onClick={onAdd} aria-label="Add transaction"><Plus size={26} strokeWidth={3} /></button>
        </nav>
      </div>

      <main className="ev-main">{children}</main>

      {more && <MoreSheet page={page} onGo={go} onClose={() => setMore(false)} />}
    </div>
  );
}

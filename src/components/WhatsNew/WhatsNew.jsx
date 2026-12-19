import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  Sparkles, RefreshCw, Bell, ShieldCheck, Heart, Search, Palette, Zap, Wallet, CreditCard,
  CalendarDays, TrendingUp, Landmark, Smartphone, ChevronDown,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { CHANGELOG, LATEST } from '../../data/changelog.js';
import { APP_VERSION, getSeenVersion, setSeenVersion, releasesSince, whatsNewDecision } from '../../lib/version.js';
import { notify, subscribeNotices, currentNotices } from '../../lib/notify.js';
import { usePageLock, haptic } from '../../lib/native.js';
import './whatsnew.css';

/** Each ChangeIcon (data/changelog.js) as an icon and a colour. */
const ICONS = {
  sparkles: [Sparkles, '#8B5CF6'],
  refresh: [RefreshCw, '#3B82F6'],
  bell: [Bell, '#F59E0B'],
  shield: [ShieldCheck, '#10B981'],
  heart: [Heart, '#F43F5E'],
  search: [Search, '#0EA5E9'],
  palette: [Palette, '#EC4899'],
  zap: [Zap, '#EAB308'],
  wallet: [Wallet, '#14B8A6'],
  card: [CreditCard, '#6366F1'],
  calendar: [CalendarDays, '#F97316'],
  chart: [TrendingUp, '#22C55E'],
  bank: [Landmark, '#64748B'],
  phone: [Smartphone, '#A855F7'],
};
const MAX_FEATURED = 6;

const longDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

/* The sheet's open state: a tiny store so the notice, Settings and anything else can open it. */
let sheet = null; // null = closed, else { since }
const sheetListeners = new Set();
const setSheet = (v) => { sheet = v; sheetListeners.forEach((l) => l()); };

/** Open "What's New". With `since`, it features every release newer than that version. */
export function openWhatsNew(since) {
  setSheet({ since: since ?? null });
}

const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * The full-screen "What's New" sheet: a bottom sheet on phones, a centred card on wide
 * screens. Tap the backdrop, drag the grabber down, Continue or Esc to close.
 */
function WhatsNewSheet({ since, onClose }) {
  const [phase, setPhase] = useState('in'); // in → open → out
  const [drag, setDrag] = useState(0);
  const [older, setOlder] = useState(false);
  const titleId = useId();
  const grab = useRef(null);
  usePageLock(true);

  const featuredReleases = since ? releasesSince(since) : [LATEST];
  const releases = featuredReleases.length ? featuredReleases : [LATEST];
  const featured = releases.flatMap((r) => r.items).slice(0, MAX_FEATURED);
  const earlier = CHANGELOG.filter((r) => !releases.includes(r));

  useEffect(() => {
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setPhase('open')));
    return () => cancelAnimationFrame(raf);
  }, []);

  const closing = useRef(false);
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setPhase('out');
    setTimeout(onClose, reduced() ? 0 : 260);
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const onGrabDown = (e) => {
    grab.current = { y: e.clientY, id: e.pointerId };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine */ }
  };
  const onGrabMove = (e) => {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    const dy = e.clientY - g.y;
    setDrag(dy > 0 ? dy : dy * 0.15);
  };
  const onGrabUp = (e) => {
    const g = grab.current;
    grab.current = null;
    if (!g) return;
    if (e.clientY - g.y > 90) { haptic(); close(); return; }
    setDrag(0);
  };

  return createPortal(
    <div className={`wn-root wn-${phase}`}>
      <div className="wn-backdrop" onClick={close} aria-hidden="true" />
      <div
        className="wn-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={drag ? { '--wn-drag': `${drag}px`, transition: 'none' } : undefined}
      >
        <div
          className="wn-grab-zone"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabUp}
          onPointerCancel={() => { grab.current = null; setDrag(0); }}
        >
          <span className="wn-grab" aria-hidden="true" />
        </div>

        <div className="wn-scroll">
          <header className="wn-head">
            <h2 id={titleId} className="wn-title">What’s New in <span className="wn-brand">FinanceOS</span></h2>
            <p className="wn-version">Version {LATEST.version} · {longDate(LATEST.date)}</p>
          </header>

          <ul className="wn-items">
            {featured.map((item, i) => {
              const [Icon, colour] = ICONS[item.icon] ?? ICONS.sparkles;
              return (
                <li key={`${item.title}-${i}`} className="wn-item" style={{ '--wn-i': i, '--wn-c': colour }}>
                  <span className="wn-item-icon" aria-hidden="true"><Icon size={26} strokeWidth={2} /></span>
                  <span className="wn-item-text">
                    <span className="wn-item-title">{item.title}</span>
                    <span className="wn-item-sub">{item.text}</span>
                  </span>
                </li>
              );
            })}
          </ul>

          {earlier.length > 0 && (
            <section className="wn-earlier">
              <button type="button" className="wn-earlier-toggle" aria-expanded={older} onClick={() => setOlder((o) => !o)}>
                Earlier updates <ChevronDown size={16} aria-hidden="true" className={older ? 'is-up' : ''} />
              </button>
              {older && earlier.map((r) => (
                <article key={r.version} className="wn-release">
                  <h3>{r.title} · {r.version}</h3>
                  <ul>
                    {r.items.map((item) => <li key={item.title}><b>{item.title}.</b> {item.text}</li>)}
                  </ul>
                </article>
              ))}
            </section>
          )}
        </div>

        <div className="wn-foot">
          <button type="button" className="wn-continue" onClick={close} data-haptic>Continue</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Mounted once at the app root: draws the sheet when something opens it. */
function WhatsNewHost() {
  const open = useSyncExternalStore(
    (l) => { sheetListeners.add(l); return () => sheetListeners.delete(l); },
    () => sheet,
    () => null,
  );
  if (!open) return null;
  return <WhatsNewSheet since={open.since} onClose={() => setSheet(null)} />;
}

const updateShowing = () => currentNotices().some((n) => n.id === 'update');

/**
 * After an update, people who already use the app see "New in X · <release title>" once, with
 * See to open the sheet. New accounts start up to date (they get set up, not release notes).
 * The last version seen is kept on this device (lib/version.js).
 */
export function WhatsNewOnUpdate() {
  const { state, synced } = useFinance();
  const hasData = state.transactions.length > 0 || state.debts.length > 0 || state.savingsGoals.length > 0;
  const legacyId = state.settings.lastSeenRelease;
  const decided = useRef(false);

  useEffect(() => {
    if (!synced || decided.current) return undefined;
    decided.current = true;
    const d = whatsNewDecision({ current: APP_VERSION, stored: getSeenVersion(), legacyId, firstRun: !hasData });
    if (d.action === 'mark') setSeenVersion(APP_VERSION);
    if (d.action !== 'show') return undefined;

    let timer = 0;
    let unsub = () => {};
    const show = () => {
      unsub();
      setSeenVersion(APP_VERSION); // once, not on every launch
      const see = () => openWhatsNew(d.since);
      notify({
        id: 'whats-new',
        tone: 'info',
        icon: 'sparkles',
        title: `New in ${APP_VERSION}`,
        text: LATEST.title,
        action: { label: 'See', onClick: see },
        onTap: see,
        duration: 8000,
      });
    };
    const wait = () => {
      clearTimeout(timer);
      // Never on top of "Update ready": after it goes.
      if (updateShowing()) return;
      timer = setTimeout(() => { if (!updateShowing()) show(); else wait(); }, 900);
    };
    unsub = subscribeNotices(wait);
    wait();
    return () => { clearTimeout(timer); unsub(); };
    // Decided once, when the data has loaded.
  }, [synced]); // eslint-disable-line react-hooks/exhaustive-deps

  return <WhatsNewHost />;
}

/** Settings row that opens the sheet: the latest release, plus history. */
export function WhatsNewButton() {
  return (
    <button
      type="button"
      onClick={() => openWhatsNew()}
      className="card w-full p-4 flex items-center gap-3 text-left hover:border-foreground/20 transition-colors"
    >
      <Sparkles className="w-5 h-5 text-attention shrink-0" />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-foreground">What’s new</span>
        <span className="block text-xs text-muted-foreground truncate">
          Version {LATEST.version} · {LATEST.title}
        </span>
      </span>
    </button>
  );
}

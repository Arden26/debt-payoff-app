import { useEffect, useMemo, useState } from 'react';
import { Sparkles, ChevronDown } from 'lucide-react';
import { WhatsNewBanner } from './WhatsNewBanner.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { Modal } from '../Shared/Modal.jsx';
import { CHANGELOG, LATEST_RELEASE, unseenReleases } from '../../data/changelog.js';
import { fmt } from '../../utils/formatters.js';
import { cn } from '../../lib/utils.js';

function Release({ release, highlight }) {
  return (
    <article className={cn('rounded-xl p-4 space-y-2', highlight ? 'border border-primary/40 bg-primary/5' : 'bg-muted/40')}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-lg leading-tight text-foreground">{release.title}</h3>
        <time dateTime={release.date} className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground shrink-0">
          {fmt.dateShort(release.date)}
        </time>
      </div>
      <ul className="space-y-1.5">
        {release.items.map((item) => (
          <li key={item} className="flex gap-2 text-sm text-muted-foreground">
            <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-primary/70 shrink-0" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

/**
 * The "What's new" window. `fresh` are the updates being announced; everything older can be
 * opened below them.
 */
export function WhatsNewDialog({ fresh, onClose }) {
  const [showOlder, setShowOlder] = useState(!fresh.length);
  const freshIds = new Set(fresh.map((r) => r.id));
  const older = CHANGELOG.filter((r) => !freshIds.has(r.id));

  return (
    <Modal title="What’s new" onClose={onClose}>
      <div className="space-y-3">
        {fresh.map((r) => <Release key={r.id} release={r} highlight />)}

        {older.length > 0 && (
          showOlder ? (
            <>
              {fresh.length > 0 && <div className="eyebrow px-1 pt-2">Earlier updates</div>}
              {older.map((r) => <Release key={r.id} release={r} />)}
            </>
          ) : (
            <button
              onClick={() => setShowOlder(true)}
              className="w-full flex items-center justify-center gap-1.5 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
            >
              Earlier updates <ChevronDown className="w-4 h-4" />
            </button>
          )
        )}

        <button onClick={onClose} className="btn-primary w-full">Got it</button>
      </div>
    </Modal>
  );
}

/** How much use comes first: a few taps or keys, or this long with the app on screen. */
const USE_TAPS = 3;
const USE_MS = 20_000;
const QUIET_MS = 1_500; // and this long since the last tap, so it never lands mid-tap

/**
 * Calls `ready` once the person has used the app a little (USE_TAPS taps, or USE_MS on screen)
 * and then paused for QUIET_MS, with no sheet open and the keyboard down. Returns a cleanup.
 */
function waitForUse(ready) {
  let taps = 0;
  let onScreen = 0;
  let lastTap = Date.now();
  let lastTick = Date.now();
  const onTap = () => { taps += 1; lastTap = Date.now(); };
  const busy = () =>
    document.hidden ||
    document.documentElement.classList.contains('kb-open') ||
    document.querySelector('[role="dialog"], [aria-modal="true"]');
  const tick = () => {
    const now = Date.now();
    if (!document.hidden) onScreen += now - lastTick;
    lastTick = now;
    if ((taps >= USE_TAPS || onScreen >= USE_MS) && now - lastTap >= QUIET_MS && !busy()) {
      stop();
      ready();
    }
  };
  document.addEventListener('pointerdown', onTap, true);
  document.addEventListener('keydown', onTap, true);
  const timer = setInterval(tick, 500);
  function stop() {
    clearInterval(timer);
    document.removeEventListener('pointerdown', onTap, true);
    document.removeEventListener('keydown', onTap, true);
  }
  return stop;
}

/**
 * Shows new updates once, after the person has used the app for a bit, as an iOS-style banner that slides down
 * from the top (see WhatsNewBanner). The last update seen is kept in the synced settings, so
 * reading it on one device marks it read on the others too.
 * Brand-new accounts don't get the history; people with existing data see the latest update.
 */
export function WhatsNewOnUpdate() {
  const { state, dispatch, synced } = useFinance();
  const lastSeen = state.settings.lastSeenRelease;
  const hasData = state.transactions.length > 0 || state.debts.length > 0 || state.savingsGoals.length > 0;
  const [closed, setClosed] = useState(false);
  const [ready, setReady] = useState(false);
  const [history, setHistory] = useState(false);

  const fresh = useMemo(
    () => (lastSeen ? unseenReleases(lastSeen) : hasData ? [CHANGELOG[0]] : []),
    [lastSeen, hasData]
  );

  // A new, empty account starts up to date.
  useEffect(() => {
    if (synced && !lastSeen && !hasData) {
      dispatch({ type: 'UPDATE_SETTINGS', payload: { lastSeenRelease: LATEST_RELEASE } });
    }
  }, [synced, lastSeen, hasData, dispatch]);

  // Wait until the person has been using the app for a bit, then arrive in a quiet moment, so
  // it catches the eye instead of being swiped past on the way in.
  const pending = synced && !closed && fresh.length > 0;
  useEffect(() => {
    if (!pending || ready) return undefined;
    return waitForUse(() => setReady(true));
  }, [pending, ready]);

  if (history) return <WhatsNewDialog fresh={[]} onClose={() => setHistory(false)} />;
  if (!synced || !ready || closed || !fresh.length) return null;
  const markSeen = () => {
    setClosed(true);
    dispatch({ type: 'UPDATE_SETTINGS', payload: { lastSeenRelease: LATEST_RELEASE } });
  };
  return (
    <WhatsNewBanner
      fresh={fresh}
      onDone={markSeen}
      onHistory={() => { markSeen(); setHistory(true); }}
    />
  );
}

/** Settings row that opens the full update history. */
export function WhatsNewButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="card w-full p-4 flex items-center gap-3 text-left hover:border-foreground/20 transition-colors"
      >
        <Sparkles className="w-5 h-5 text-attention shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-foreground">What’s new</span>
          <span className="block text-xs text-muted-foreground truncate">
            Latest: {CHANGELOG[0].title} · {fmt.dateShort(CHANGELOG[0].date)}
          </span>
        </span>
      </button>
      {open && <WhatsNewDialog fresh={[]} onClose={() => setOpen(false)} />}
    </>
  );
}

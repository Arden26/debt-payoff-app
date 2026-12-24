import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { TreePine, MoonStar, Heart, Leaf, Flower2, PartyPopper, Ghost, Flame, Gift, Egg, Globe, Palette, Flag, Sparkles, Lamp } from 'lucide-react';
import { useFinance } from '../context/FinanceContext.jsx';
import { notify } from '../lib/notify.js';
import { reducedMotion } from '../lib/motion.js';
import { activeHoliday, holidayById, holidayPrefs } from './holidays.js';
import './holidays.css';

/**
 * Holiday looks: a light layer of seasonal motion (snow, lights, lanterns...), the style's glow
 * tinted in the holiday's colours, and a small icon in the top bar. Nothing here takes a tap
 * away from the page (the layer ignores the pointer) and it all stops with Reduce Motion.
 */

export const ICONS = {
  tree: TreePine, moon: MoonStar, heart: Heart, leaf: Leaf, flower: Flower2, party: PartyPopper, ghost: Ghost,
  flame: Flame, gift: Gift, egg: Egg, globe: Globe, palette: Palette, flag: Flag, menorah: Sparkles, lantern: Lamp,
};

// ── Preview (Settings "Preview" buttons) ──────────────────────────────────────

let preview = null;
let previewTimer = 0;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
/** Show a holiday's look for a few seconds, whatever the date and settings. */
export function previewHoliday(id, ms = 9000) {
  clearTimeout(previewTimer);
  preview = id ? { id, at: Date.now() } : null;
  emit();
  if (id) previewTimer = setTimeout(() => { preview = null; emit(); }, ms);
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
const getPreview = () => preview;

/** The holiday showing now (preview first), re-checked when the app comes back and every half hour. */
export function useHoliday() {
  const { state } = useFinance();
  const settings = state.settings;
  const shown = useSyncExternalStore(subscribe, getPreview, getPreview);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => document.visibilityState === 'visible' && setTick((n) => n + 1);
    document.addEventListener('visibilitychange', bump);
    const id = setInterval(bump, 30 * 60 * 1000);
    return () => { document.removeEventListener('visibilitychange', bump); clearInterval(id); };
  }, []);
  return useMemo(() => {
    if (shown) {
      const h = holidayById(shown.id);
      return h ? { ...h, preview: shown.at } : null;
    }
    return activeHoliday(new Date(), holidayPrefs(settings));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, settings.holidayLooks, settings.holidayPicks, settings.holidayCountry, tick]);
}

// ── Particles ─────────────────────────────────────────────────────────────────

/** Same holiday, same pattern: a small seeded random so particles don't jump on re-render. */
function seeded(str) {
  let a = 0;
  for (const ch of str) a = (a * 31 + ch.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const COUNT = { snow: 30, leaves: 12, petals: 14, confetti: 18, lights: 14, hearts: 10, lanterns: 10, stars: 18, fireworks: 4, bats: 5, colors: 6 };
const MOVE = { snow: 'fall', leaves: 'fall', petals: 'fall', confetti: 'fall', lights: 'rise', hearts: 'rise', lanterns: 'rise', stars: 'twinkle', fireworks: 'burst', bats: 'fly', colors: 'puff' };
const SIZE = { snow: [3, 8], leaves: [12, 18], petals: [9, 14], confetti: [5, 8], lights: [6, 12], hearts: [10, 16], lanterns: [12, 18], stars: [8, 14], fireworks: [3, 4], bats: [18, 26], colors: [120, 220] };
const TIME = { fall: [9, 16], rise: [10, 17], twinkle: [2.6, 4.6], burst: [4, 6], fly: [14, 22], puff: [7, 11] };

const SHAPES = {
  stars: 'M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z',
  hearts: 'M12 21s-7.5-4.6-10-9.2C.3 8.6 2.2 4 6.3 4c2.3 0 3.9 1.3 5.7 3.4C13.8 5.3 15.4 4 17.7 4c4.1 0 6 4.6 4.3 7.8C19.5 16.4 12 21 12 21z',
  leaves: 'M3 21C3 10 10 3 21 3c0 11-7 18-18 18zm0 0 9-9',
  petals: 'M12 1c4 4 6 7 6 11a6 6 0 0 1-12 0c0-4 2-7 6-11z',
  bats: 'M12 9c-1-2-2-2-2-2l-.5 2C7 8 3 6 0 7c2 1 3 3 3 5 1-1 3-1 4 0 1-1 3-1 4 1h2c1-2 3-2 4-1 1-1 3-1 4 0 0-2 1-4 3-5-3-1-7 1-9.5 2L14 7s-1 0-2 2z',
};

function particles(h) {
  const rnd = seeded(h.id);
  const pick = (lo, hi) => lo + (hi - lo) * rnd();
  const move = MOVE[h.effect];
  const [s0, s1] = SIZE[h.effect];
  const [t0, t1] = TIME[move];
  const colours = h.colors;
  return Array.from({ length: COUNT[h.effect] }, (_, i) => {
    const t = pick(t0, t1);
    return {
      i,
      style: {
        '--x': `${(i + rnd()) * (100 / COUNT[h.effect])}%`,
        '--y': `${pick(4, 46)}%`,
        '--s': `${pick(s0, s1).toFixed(1)}px`,
        '--t': `${t.toFixed(2)}s`,
        '--d': `${(-pick(0, t)).toFixed(2)}s`,
        '--dx': `${pick(-40, 40).toFixed(0)}px`,
        '--r': `${pick(-180, 180).toFixed(0)}deg`,
        '--c': colours[i % colours.length],
      },
    };
  });
}

function Particle({ effect, style }) {
  if (effect === 'fireworks') {
    return (
      <span className="hol-burst" style={style}>
        {Array.from({ length: 12 }, (_, k) => <i key={k} style={{ '--a': `${k * 30}deg` }} />)}
      </span>
    );
  }
  const path = SHAPES[effect];
  return (
    <span className="hol-p" style={style}>
      {path ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg> : <i />}
    </span>
  );
}

// ── The layer ─────────────────────────────────────────────────────────────────

const GREETED = 'financeos-holiday-greeted';

/** Mounted once inside each style's frame. */
export function HolidayLayer() {
  const h = useHoliday();
  const id = h?.id ?? null;

  // Tint the style's glow and tell the CSS which holiday is on.
  useEffect(() => {
    const root = document.documentElement;
    if (!h) { delete root.dataset.holiday; return undefined; }
    root.dataset.holiday = h.id;
    root.style.setProperty('--hol-1', h.colors[0]);
    root.style.setProperty('--hol-2', h.colors[1]);
    return () => {
      delete root.dataset.holiday;
      root.style.removeProperty('--hol-1');
      root.style.removeProperty('--hol-2');
    };
  }, [h]);

  // A short hello the first time a holiday shows each year (not for previews).
  useEffect(() => {
    if (!h || h.preview) return undefined;
    const key = `${h.id}:${new Date(h.peak).getUTCFullYear()}`;
    let seen = '';
    try { seen = localStorage.getItem(GREETED) ?? ''; } catch { /* private mode */ }
    if (seen === key) return undefined;
    const timer = setTimeout(() => {
      try { localStorage.setItem(GREETED, key); } catch { /* private mode */ }
      notify({ id: 'holiday', icon: 'sparkles', tone: 'info', title: `${h.greet}!`, text: 'A little holiday look for the next few days. Change it in Settings.' });
    }, 2500);
    return () => clearTimeout(timer);
  }, [h]);

  const list = useMemo(() => (h ? particles(h) : []), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!h || reducedMotion()) return null;
  return createPortal(
    <div key={`${h.id}${h.preview ?? ''}`} className="hol-layer" data-effect={h.effect} data-move={MOVE[h.effect]} data-light={h.light ?? undefined} aria-hidden="true">
      {list.map((p) => <Particle key={p.i} effect={h.effect} style={p.style} />)}
    </div>,
    document.body,
  );
}

/** The small holiday icon in the top bar; tapping it says hello again. */
export function HolidayBadge({ className = '' }) {
  const h = useHoliday();
  if (!h) return null;
  const Icon = ICONS[h.icon] ?? Sparkles;
  return (
    <button
      type="button"
      className={`hol-badge ${className}`}
      aria-label={h.greet}
      title={h.greet}
      onClick={() => notify({ id: 'holiday', icon: 'sparkles', tone: 'info', title: `${h.greet}!`, text: 'Change holiday looks any time in Settings.' })}
    >
      <Icon size={17} />
    </button>
  );
}

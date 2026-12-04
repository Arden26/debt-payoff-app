import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Motion helpers for the styles with their own layout (Mint, Vault, Sky, Bloom).
 * Everything here is skipped when the device asks for reduced motion.
 */

export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const canHover = () => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

// Cards and tiles that rise in, one after another, when a page opens or they scroll into view.
const REVEAL = '.ui-card, .card, .stat-tile, .goal-tile, .cat-tile, .bento, .hero-float, .needs-you, .reveal';

/**
 * Staggered entrance for the current page. Marks elements with data-reveal (an attribute React
 * leaves alone, so re-renders never hide anything), then flips each to "in" as it comes into view.
 */
export function useReveal(root, key, enabled) {
  useEffect(() => {
    const el = root.current;
    if (!el || !enabled || reducedMotion() || !('IntersectionObserver' in window)) return undefined;
    const items = [...el.querySelectorAll(REVEAL)].filter((n) => !n.parentElement?.closest(REVEAL));
    let batch = 0;
    const io = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting).forEach((e) => {
        e.target.style.setProperty('--i', String(Math.min(batch++, 8)));
        e.target.dataset.reveal = 'in';
        io.unobserve(e.target);
      });
      requestAnimationFrame(() => { batch = 0; });
    }, { rootMargin: '0px 0px -6% 0px' });
    items.forEach((n) => { n.dataset.reveal = 'wait'; io.observe(n); });
    // Never leave anything hidden: whatever hasn't come into view after a while just shows.
    const safety = setTimeout(() => items.forEach((n) => { if (n.dataset.reveal === 'wait' && n.getBoundingClientRect().top < window.innerHeight) n.dataset.reveal = 'in'; }), 1600);
    return () => { io.disconnect(); clearTimeout(safety); items.forEach((n) => { n.dataset.reveal = 'in'; }); };
  }, [root, key, enabled]);
}

/** A number that counts up to its value (and glides to new values). */
export function useCountUp(value, { duration = 1100 } = {}) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0));
  const from = useRef(reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) { setShown(value); from.current = value; return undefined; }
    const start = performance.now();
    const a = from.current;
    let raf;
    const tick = (t) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(2, -10 * p); // ease-out expo
      const v = a + (value - a) * (p === 1 ? 1 : eased);
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, duration]);
  return shown;
}

/**
 * Pointer tilt + light position for a card. Sets --rx/--ry (degrees) and --px/--py (-1…1) on the
 * element. On touch screens the card drifts gently with scrolling instead.
 */
export function useTilt(ref, { max = 10 } = {}) {
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion()) return undefined;
    const set = (px, py) => {
      el.style.setProperty('--px', px.toFixed(3));
      el.style.setProperty('--py', py.toFixed(3));
      el.style.setProperty('--rx', `${(-py * max).toFixed(2)}deg`);
      el.style.setProperty('--ry', `${(px * max).toFixed(2)}deg`);
    };
    if (canHover()) {
      const move = (e) => {
        const r = el.getBoundingClientRect();
        set(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
        el.dataset.tilting = 'on';
      };
      const leave = () => { set(0, 0); delete el.dataset.tilting; };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerleave', leave);
      return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); };
    }
    let raf;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const p = Math.max(-1, Math.min(1, (r.top + r.height / 2) / window.innerHeight * 2 - 1));
        set(Math.sin(window.scrollY / 160) * 0.5, p * 0.8);
      });
    };
    const onTilt = (e) => {
      if (e.gamma == null) return;
      set(Math.max(-1, Math.min(1, e.gamma / 30)), Math.max(-1, Math.min(1, (e.beta - 45) / 30)));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('deviceorientation', onTilt);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', onScroll); window.removeEventListener('deviceorientation', onTilt); };
  }, [ref, max]);
}

/**
 * A highlight that slides to the current item of a nav (bottom bar or sidebar). Writes the
 * active item's box, and its icon's box, as CSS variables on the container.
 */
export function useNavIndicator(ref, itemSelector, deps) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    const measure = () => {
      const item = box.querySelector(itemSelector);
      if (!item || item.offsetParent === null) { box.style.setProperty('--ind-o', '0'); return; }
      const b = box.getBoundingClientRect();
      const r = item.getBoundingClientRect();
      const icon = (item.querySelector('.nav-icon') ?? item).getBoundingClientRect();
      const v = { 'ind-x': r.left - b.left, 'ind-y': r.top - b.top, 'ind-w': r.width, 'ind-h': r.height,
        'icon-x': icon.left - b.left, 'icon-y': icon.top - b.top, 'icon-w': icon.width, 'icon-h': icon.height };
      Object.entries(v).forEach(([k, n]) => box.style.setProperty(`--${k}`, `${n}px`));
      box.style.setProperty('--ind-o', '1');
    };
    measure();
    // Some designs resize the current item (Bloom's pill grows): measure again once it settles.
    const t = setTimeout(measure, 420);
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Marks <html data-scrolled> once the page has scrolled a little (glass bars, compact headers). */
export function useScrolledFlag() {
  useEffect(() => {
    const root = document.documentElement;
    const on = () => { const s = window.scrollY > 8; if ((root.dataset.scrolled === '1') !== s) root.dataset.scrolled = s ? '1' : '0'; };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
}

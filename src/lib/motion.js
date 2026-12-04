import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Motion helpers shared by the styles.
 * Everything here is skipped when the device asks for reduced motion.
 */

export const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;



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

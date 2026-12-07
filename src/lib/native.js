import { useEffect, useRef, useState } from 'react';

/**
 * Make the web app behave like an iPhone app (see styles/native.css for the CSS half):
 * no pinch or double-tap zoom, the keyboard never hides the field you're typing in, a light
 * haptic tick on taps that change something, and bottom sheets you can swipe down to close.
 */

const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const isTextField = (el) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file'].includes(el.type)));

/* ── Haptics ─────────────────────────────────────────────────────────────────────────────── */

let switchLabel = null;
/**
 * A light tap of the Taptic Engine. iOS has no vibration API, but since iOS 18 toggling a
 * native switch control plays the system haptic, and it works from a hidden one inside a tap.
 * Android uses navigator.vibrate. Silently does nothing anywhere else.
 */
export function haptic() {
  try {
    if (navigator.vibrate) { navigator.vibrate(8); return; }
    if (!isTouch() || isTextField(document.activeElement)) return; // never steal focus from a field
    if (!switchLabel) {
      switchLabel = document.createElement('label');
      switchLabel.setAttribute('aria-hidden', 'true');
      switchLabel.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9px;top:0';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;
      switchLabel.appendChild(input);
      document.body.appendChild(switchLabel);
    }
    switchLabel.click();
  } catch { /* no haptics here */ }
}

// Taps that change where you are or what's selected get a tick: tab bars, segmented controls,
// switches, the amount keypad. Anything else can opt in with data-haptic.
const HAPTIC_TARGETS = [
  '[data-haptic]',
  'nav button', 'nav a',
  '[role="tab"]', '[role="switch"]', '[role="radio"]',
  '.ad-key', '.ad-chip', '.au-add', '.nav-add', '.seg-item',
].join(',');

/* ── Keyboard ────────────────────────────────────────────────────────────────────────────── */

/**
 * iOS doesn't resize the page for the on-screen keyboard: it slides the visible area instead,
 * which can leave a field (or a bottom sheet's Save button) underneath the keys. Publish the
 * keyboard's height as --kb so sheets can sit on top of it, flag html.kb-open so fixed tab bars
 * get out of the way, and bring the focused field into view.
 */
function stopContactAutofill() {
  // iOS offers "AutoFill Contact" on anything that looks like a name field. Nothing here is a
  // contact form, so switch autofill off for text fields (login fields keep it) just before focus.
  const fix = (e) => {
    const el = e.target instanceof Element ? e.target.closest('input, textarea') : null;
    if (!el || el.hasAttribute('autocomplete') || !isTextField(el)) return;
    if (el.tagName === 'INPUT' && !['text', 'search', ''].includes(el.getAttribute('type') || '')) return;
    el.setAttribute('autocomplete', 'off');
  };
  document.addEventListener('pointerdown', fix, true);
  document.addEventListener('focusin', fix, true);
}

function watchKeyboard() {
  stopContactAutofill();
  const vv = window.visualViewport;
  const root = document.documentElement;
  if (vv) {
    const update = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty('--kb', `${kb}px`);
      root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
      root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      root.classList.toggle('kb-open', kb > 120 && isTextField(document.activeElement));
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    document.addEventListener('focusout', () => setTimeout(update, 50));
  }
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!isTextField(el) || !isTouch() || el.tagName === 'SELECT') return;
    // Wait for the keyboard to finish sliding up, then centre the field if it's covered.
    setTimeout(() => {
      if (document.activeElement !== el) return;
      const r = el.getBoundingClientRect();
      const bottom = vv ? vv.height + vv.offsetTop : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      if (r.bottom > bottom - 12 || r.top < top + 12) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 320);
  });
}

/* ── Zoom ────────────────────────────────────────────────────────────────────────────────── */

/**
 * Pinch-to-zoom. Safari ignores user-scalable=no, so cancel its gesture events and two-finger
 * moves. Double-tap zoom is handled in CSS (touch-action: manipulation), and focus zoom by
 * keeping every field at 16px or more.
 */
function stopZoom() {
  const cancel = (e) => e.preventDefault();
  document.addEventListener('gesturestart', cancel, { passive: false });
  document.addEventListener('gesturechange', cancel, { passive: false });
  document.addEventListener('gestureend', cancel, { passive: false });
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
}

let installed = false;
/** Call once at startup. */
export function installNative() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const root = document.documentElement;
  const standalone = window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
  root.classList.toggle('standalone', Boolean(standalone));
  if (isTouch()) root.classList.add('touch');
  stopZoom();
  watchKeyboard();
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest(HAPTIC_TARGETS) : null;
    if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') haptic();
  }, true);
}

/* ── Sheets ──────────────────────────────────────────────────────────────────────────────── */

/**
 * Swipe a bottom sheet down to close it, like iOS. Drag starts on the sheet's top area (its grab
 * handle and header) or anywhere once its content is scrolled to the top; the sheet follows the
 * finger, and closes if pulled past a quarter of its height or flicked. Phone-sized screens only.
 * Returns a callback ref for the sheet element (works through portals that mount late).
 */
export function useSwipeToClose(onClose, { enabled = true } = {}) {
  const [sheet, setSheet] = useState(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!sheet || !enabled) return undefined;
    let startY = 0; let startT = 0; let dy = 0; let dragging = false; let decided = false;

    const scroller = (target) => {
      for (let el = target; el && el !== sheet; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el;
      }
      return sheet.scrollHeight > sheet.clientHeight + 1 ? sheet : null;
    };

    const down = (e) => {
      if (e.touches.length !== 1 || window.innerWidth > 700) return;
      if (isTextField(e.target) || e.target.closest?.('input[type="range"], .ad-chips, [data-no-swipe]')) return;
      const sc = scroller(e.target);
      if (sc && sc.scrollTop > 0) return; // scrolling the content, not the sheet
      startY = e.touches[0].clientY; startT = Date.now(); dy = 0; dragging = true; decided = false;
    };
    const move = (e) => {
      if (!dragging) return;
      const d = e.touches[0].clientY - startY;
      if (!decided) {
        if (Math.abs(d) < 6) return;
        decided = true;
        if (d < 0) { dragging = false; return; } // an upward swipe scrolls
        sheet.style.transition = 'none';
        sheet.style.animation = 'none';
      }
      dy = Math.max(0, d);
      e.preventDefault();
      sheet.style.transform = `translate3d(0, ${dy}px, 0)`;
    };
    const up = () => {
      if (!dragging) return;
      dragging = false;
      if (!decided) return;
      const fast = dy / Math.max(1, Date.now() - startT) > 0.6;
      const far = dy > sheet.offsetHeight * 0.25;
      sheet.style.transition = 'transform .28s cubic-bezier(.32, .72, 0, 1)';
      if (fast || far) {
        sheet.style.transform = 'translate3d(0, 110%, 0)';
        haptic();
        setTimeout(() => onCloseRef.current?.(), 200);
      } else {
        sheet.style.transform = '';
        setTimeout(() => { sheet.style.transition = ''; }, 300);
      }
    };

    sheet.addEventListener('touchstart', down, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: false });
    sheet.addEventListener('touchend', up);
    sheet.addEventListener('touchcancel', up);
    return () => {
      sheet.removeEventListener('touchstart', down);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchend', up);
      sheet.removeEventListener('touchcancel', up);
    };
  }, [sheet, enabled]);

  return setSheet;
}

import { useEffect, useRef, useState } from 'react';

/**
 * Make the web app behave like an iPhone app (see styles/native.css for the CSS half):
 * no pinch or double-tap zoom, the keyboard never hides the field you're typing in, a light
 * haptic tick on taps that change something, and bottom sheets you can swipe down to close.
 */

const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
// iOS slides the screen for the keyboard instead of resizing the page (Android resizes it, which
// the viewport tag asks for), so the keyboard tricks below are for iOS only.
const isIOS = () => typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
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

// The keyboard's last real height, so the next one can be met halfway: sheets start rising the
// moment a field is tapped instead of jumping once the keyboard has finished sliding up.
const KB_KEY = 'fos.kbHeight';
// A real iPhone keyboard (with its suggestion bar) is about 260-420pt, never most of the screen.
// iOS 26 home-screen apps can report a viewport that never grows back after the keyboard closes,
// which once produced "keyboards" taller than the screen: a sheet squashed into a strip at the
// top with only its Save and Cancel buttons showing. Anything outside this range is ignored.
const plausibleKb = (kb) => kb >= 150 && kb <= window.innerHeight * 0.6;
let kbHeight = 0;
try {
  kbHeight = Number(localStorage.getItem(KB_KEY)) || 0;
  if (kbHeight && typeof window !== 'undefined' && !plausibleKb(kbHeight)) { kbHeight = 0; localStorage.removeItem(KB_KEY); }
} catch { /* private mode */ }

// Fields that bring up the keyboard (date and time pickers don't).
const opensKeyboard = (el) =>
  isTextField(el) && el.tagName !== 'SELECT' && el.getAttribute('inputmode') !== 'none' &&
  !(el.tagName === 'INPUT' && /^(date|time|datetime-local|month|week)$/.test(el.type));
const inOverlay = (el) => Boolean(el?.closest?.('[role="dialog"]'));

function watchKeyboard() {
  stopContactAutofill();
  const vv = window.visualViewport;
  const root = document.documentElement;
  let guessUntil = 0; // while the keyboard is on its way up, trust the guess over the viewport

  const setVars = (kb, top, height) => {
    root.style.setProperty('--kb', `${kb}px`);
    root.style.setProperty('--vvt', `${top}px`);
    root.style.setProperty('--vvh', `${height}px`);
  };

  if (vv) {
    // iOS 26 home-screen apps can keep reporting a shrunk viewport after the keyboard has gone,
    // which looks exactly like a keyboard. So the viewport's size alone never means a keyboard:
    // only a viewport that actually shrank after a field got focus does (keyboardUp), and it
    // stays up until focus leaves the fields or the viewport grows back.
    let keyboardUp = false;
    let focusAt = 0;     // when a field got focus with no keyboard up
    let shrankAt = 0;    // when the viewport last got noticeably shorter
    let lastH = vv.height;

    const close = () => {
      keyboardUp = false;
      setVars(0, 0, window.innerHeight);
      root.classList.remove('kb-open');
    };

    const update = (e) => {
      // A mouse-and-trackpad computer has no on-screen keyboard. Its viewport changes (a window
      // resized, a browser panel opening) must never squeeze a sheet as if one came up.
      if (!isTouch()) { if (keyboardUp || root.classList.contains('kb-open')) close(); return; }
      const h = vv.height;
      if (e?.type === 'resize') {
        if (h < lastH - 100) shrankAt = Date.now();
        // The viewport grew back a lot: the keyboard went away, even if the field kept focus.
        if (h > lastH + 100) keyboardUp = false;
      }
      lastH = h;
      const kb = Math.max(0, Math.round(window.innerHeight - h - vv.offsetTop));
      const active = document.activeElement;
      const typing = isTextField(active);
      if (typing && !keyboardUp && shrankAt > focusAt && kb > 120 && plausibleKb(kb)) keyboardUp = true;
      if (typing && !keyboardUp && Date.now() < guessUntil) return; // still sliding up
      if (!typing || !keyboardUp || kb <= 120 || !plausibleKb(kb)) {
        // No field, no keyboard that came up for it, or a size no keyboard has: sheets get the
        // whole screen back.
        close();
      } else {
        setVars(kb, Math.round(vv.offsetTop), Math.round(h));
        root.classList.add('kb-open');
        if (opensKeyboard(active) && Math.abs(kb - kbHeight) > 2) {
          kbHeight = kb;
          try { localStorage.setItem(KB_KEY, String(kb)); } catch { /* fine */ }
        }
      }
      // With the page locked behind a sheet there's nothing to scroll to: if iOS slid the page
      // up anyway to show the field, put it back. The sheet already sits on top of the keyboard.
      if (pageLocks > 0 && document.body.style.position === 'fixed' && window.scrollY !== 0) window.scrollTo(0, 0);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    document.addEventListener('focusin', (e) => {
      if (isTextField(e.target) && !keyboardUp) focusAt = Date.now();
    }, true);
    document.addEventListener('focusout', () => setTimeout(() => {
      if (!isTextField(document.activeElement)) { guessUntil = 0; keyboardUp = false; }
      update();
    }, 50));

    // A tap on a field in a sheet: move the sheet up with the keyboard, like Messages, using the
    // keyboard's height from last time (or a typical iPhone one). The real size corrects it, and
    // if no keyboard comes (a field focused by code, a hardware keyboard) the sheet goes back.
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!isIOS() || !isTouch() || window.innerWidth > 700 || !opensKeyboard(el) || !inOverlay(el)) return;
      if (root.classList.contains('kb-open')) return;
      const kb = plausibleKb(kbHeight) ? kbHeight : Math.round(window.innerHeight * 0.4);
      guessUntil = Date.now() + 900;
      setVars(kb, 0, window.innerHeight - kb);
      root.classList.add('kb-open');
      setTimeout(update, 950);
    });
  }

  // iOS scrolls the whole page to show a field it thinks the keyboard will cover. In a sheet that
  // is the "page lifts" jump: the sheet already moves itself above the keyboard, so hide the field
  // for the instant iOS checks, and it stays put.
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!isIOS() || !opensKeyboard(el) || !inOverlay(el)) return;
    el.style.opacity = '0';
    requestAnimationFrame(() => requestAnimationFrame(() => { el.style.opacity = ''; }));
  }, true);

  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!isTextField(el) || !isTouch() || el.tagName === 'SELECT') return;
    if (el.closest('[data-kb-dock]')) return; // a composer rides on the keyboard by itself
    // Wait for the keyboard to finish sliding up, then centre the field if it's covered.
    setTimeout(() => {
      if (document.activeElement !== el) return;
      const r = el.getBoundingClientRect();
      const bottom = vv ? vv.height + vv.offsetTop : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      if (r.bottom > bottom - 12 || r.top < top + 12) el.scrollIntoView({ block: inOverlay(el) ? 'nearest' : 'center', behavior: 'smooth' });
    }, 380);
  });
}

/* ── Page lock ───────────────────────────────────────────────────────────────────────────── */

/**
 * While a sheet is open the page behind it stays exactly where it is: it can't be scrolled, and
 * the keyboard can't push it up. On a phone the body is pinned in place (overflow: hidden alone
 * doesn't stop iOS); on a computer hiding the scrollbar is enough. Counted, so sheets can stack.
 */
let pageLocks = 0;
let lockedY = 0;
function lockPage() {
  if (pageLocks++ > 0) return;
  const { body } = document;
  if (isTouch()) {
    lockedY = window.scrollY;
    Object.assign(body.style, { position: 'fixed', top: `-${lockedY}px`, left: '0', right: '0', width: '100%' });
  }
  body.style.overflow = 'hidden';
  document.documentElement.classList.add('page-locked');
}
function unlockPage() {
  if (pageLocks === 0 || --pageLocks > 0) return;
  const { body } = document;
  const wasPinned = body.style.position === 'fixed';
  Object.assign(body.style, { position: '', top: '', left: '', right: '', width: '', overflow: '' });
  document.documentElement.classList.remove('page-locked');
  if (wasPinned) window.scrollTo({ top: lockedY, behavior: 'instant' });
}
/** Keep the page behind still for as long as the calling sheet is on screen. */
export function usePageLock(active = true) {
  useEffect(() => {
    if (!active) return undefined;
    lockPage();
    return unlockPage;
  }, [active]);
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

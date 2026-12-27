import { useEffect, useRef, useState } from 'react';
import { APP_VERSION } from './version.js';
import { appHaptic, inApp } from './iosApp.js';
import { openTappedReminders } from './appReminders.js';

/**
 * Make the web app behave like an iPhone app (see styles/native.css for the CSS half):
 * no pinch or double-tap zoom, the keyboard never hides the field you're typing in, a light
 * haptic tick on taps that change something, and bottom sheets you can swipe down to close.
 */

const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
// iOS slides the screen for the keyboard instead of resizing the page (Android resizes it, which
// the viewport tag asks for), so the keyboard tricks below are for iOS only.
export const isIOS = () => typeof navigator !== 'undefined' &&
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
 * Android uses navigator.vibrate, and our own iPhone app the real thing (kind: see appHaptic).
 * Silently does nothing anywhere else.
 */
export function haptic(kind = 'tap') {
  try {
    if (inApp()) { appHaptic(kind); return; }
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
    // Safari moves focus to the hidden switch when it's clicked: give it straight back, or typing
    // on a keyboard (and anything that follows focus) would land on the switch.
    const before = document.activeElement;
    switchLabel.click();
    const input = switchLabel.firstChild;
    if (document.activeElement === input) {
      if (before && before !== document.body && before !== input && typeof before.focus === 'function') before.focus({ preventScroll: true });
      else input.blur();
    }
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

const isStandalone = () => typeof window !== 'undefined' &&
  (inApp() || window.navigator.standalone === true || Boolean(window.matchMedia?.('(display-mode: standalone)').matches));
const isIPhone = () => typeof navigator !== 'undefined' && /iP(hone|od)/.test(navigator.userAgent);

/*
 * How tall the app really is. An iPhone home-screen app always fills the screen, but after the
 * keyboard has been up iOS can go on reporting a much shorter page (window.innerHeight, the
 * visual viewport and 100dvh all stay small) until you switch apps and come back. So there the
 * tallest height seen at this width is the truth, not what iOS says right now. Anywhere else a
 * window can really change size, so the current height is used.
 */
const tallest = {};
function fullHeight() {
  const now = window.innerHeight;
  if (!isIPhone() || !isStandalone()) return now;
  const w = window.innerWidth;
  tallest[w] = Math.max(tallest[w] || 0, now);
  return tallest[w];
}

// A real iPhone keyboard (with its suggestion bar) is about 260-420pt, never most of the screen.
const plausibleKb = (kb) => kb >= 150 && kb <= fullHeight() * 0.6;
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
// iOS 26 floats its form bar (previous, next, done) over the page just above the keys, so the
// last 64pt above the keyboard are covered too. Our own iPhone app has no such bar.
const KB_BAR = inApp() ? 0 : 64;

/* ── A screen iOS left out of place ──────────────────────────────────────────────────────────
 * After the keyboard closes, an iPhone home-screen app can be left with a page that is too short
 * or slid up the screen, so a sheet shows as a strip at the top with nothing under it. Only
 * switching apps put it right. Sheets no longer take their size from what iOS reports then (see
 * watchKeyboard), and these steps make iOS measure the screen again, gentlest first. What
 * happened is noted and sent with the app's feedback, so a case that still slips through can be
 * seen exactly instead of guessed at.
 */
let pageLocks = 0;
let stuckCheck = () => {};
let sheetOpened = () => {};

const viewportFacts = () => {
  const vv = window.visualViewport;
  return {
    ih: window.innerHeight, ch: document.documentElement.clientHeight, full: fullHeight(),
    vh: Math.round(vv?.height ?? 0), vt: Math.round(vv?.offsetTop ?? 0), pt: Math.round(vv?.pageTop ?? 0),
    sy: Math.round(window.scrollY), hh: document.documentElement.offsetHeight, sw: window.screen?.width, sh: window.screen?.height,
    lock: pageLocks, app: isStandalone(), kb: kbHeight,
    up: document.documentElement.classList.contains('kb-open'),
  };
};

const REPORT_KEY = 'fos.screenReport';
function reportStuck(fixedBy, before) {
  try {
    const last = Number(localStorage.getItem(REPORT_KEY)) || 0;
    if (Date.now() - last < 12 * 3600 * 1000) return;
    localStorage.setItem(REPORT_KEY, String(Date.now()));
    const message = `[auto] Screen left out of place after the keyboard. Put right by: ${fixedBy}. ` +
      `Before ${JSON.stringify(before)} after ${JSON.stringify(viewportFacts())}`;
    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bug', message: message.slice(0, 1900), page: 'screen', version: APP_VERSION,
        auto: {
          screen: `${window.innerWidth}x${window.innerHeight}`,
          findings: [{ check: 'stuck-screen', target: `put-right-by.${fixedBy}`, h: before.ih, over: before.full - before.ih }],
        },
      }),
      keepalive: true,
    }).catch(() => { /* offline */ });
  } catch { /* fine */ }
}

const HEAL_STEPS = [
  ['scroll', () => {
    // The page slid up for the keyboard and never came back: nudge it home.
    const y = pageLocks > 0 && document.body.style.position === 'fixed' ? 0 : window.scrollY;
    window.scrollTo(window.scrollX, y + 1);
    window.scrollTo(window.scrollX, y);
  }],
  ['viewport', () => {
    // Changing the viewport tag makes iOS work the page size out again.
    const meta = document.querySelector('meta[name="viewport"]');
    const content = meta?.getAttribute('content');
    if (!content) return;
    meta.setAttribute('content', 'width=device-width, initial-scale=1');
    requestAnimationFrame(() => meta.setAttribute('content', content));
  }],
  ['redraw', () => {
    // Take the app off the page for an instant; iOS measures again when it comes back.
    const app = document.getElementById('root');
    if (!app) return;
    const scrolled = [...app.querySelectorAll('*')].filter((el) => el.scrollTop > 0).map((el) => [el, el.scrollTop]);
    app.style.display = 'none';
    void app.offsetHeight;
    app.style.display = '';
    for (const [el, top] of scrolled) el.scrollTop = top;
  }],
];

function watchKeyboard() {
  stopContactAutofill();
  const vv = window.visualViewport;
  const root = document.documentElement;
  let guessUntil = 0; // while the keyboard is on its way up, trust the guess over the viewport

  const setVar = (name, px) => (px == null ? root.style.removeProperty(name) : root.style.setProperty(name, `${px}px`));

  if (vv) {
    // A short viewport alone never means a keyboard (iOS can leave it short after one closes).
    // Only a viewport that shrank after a field got focus does (keyboardUp), and it stays up
    // until focus leaves the fields or the viewport grows back.
    let keyboardUp = false;
    let focusAt = 0;     // when a field got focus with no keyboard up
    let shrankAt = 0;    // when the viewport last got noticeably shorter
    let lastH = vv.height;

    // iOS can slide the whole app up behind a sheet while the keyboard is up, by as much as the
    // keyboard's height, each time you type or drag. With the page pinned there is nothing up
    // there to see, so send it straight home and leave the sheet alone meanwhile: chasing the
    // slide and then coming back is what made the chat bob up and down. Only a slide iOS won't
    // undo is followed, once, after it has had time to.
    let settling = 0;
    const pinned = () => pageLocks > 0 && document.body.style.position === 'fixed';
    const setTop = () => {
      const top = Math.max(0, Math.round(vv.offsetTop));
      setVar('--vvt', isTouch() && top > 1 ? top : null);
    };
    const followSlide = () => {
      if (!pinned() || window.scrollY === 0) {
        clearTimeout(settling);
        settling = 0;
        setTop();
        return;
      }
      window.scrollTo(0, 0);
      if (!settling) {
        settling = setTimeout(() => {
          settling = 0;
          setTop();
          if (keyboardUp && vv.offsetTop > 1) reportStuck('nothing', viewportFacts()); // still slid while typing
        }, 200);
      }
    };

    // With no keyboard a sheet is laid out by CSS alone, against the page itself. The two
    // variables are only set when iOS has the page out of place: shorter than the app really is
    // (the sheet then gets the real height) or slid up the screen (the sheet follows it down).
    const close = () => {
      keyboardUp = false;
      root.classList.remove('kb-open');
      setVar('--kb', 0);
      const full = fullHeight();
      setVar('--vvh', isTouch() && full - window.innerHeight > 4 ? full : null);
      followSlide();
    };

    const update = (e) => {
      // A mouse-and-trackpad computer has no on-screen keyboard. Its viewport changes (a window
      // resized, a browser panel opening) must never squeeze a sheet as if one came up.
      if (!isTouch()) { close(); return; }
      const h = vv.height;
      if (e?.type === 'resize') {
        if (h < lastH - 100) shrankAt = Date.now();
        // The viewport grew back a lot: the keyboard went away, even if the field kept focus.
        if (h > lastH + 100) keyboardUp = false;
      }
      lastH = h;
      // Measured against the app's real height, so it holds whether or not iOS also shrinks the
      // page for the keyboard, and whatever it left behind last time. How far the app is slid up
      // (offsetTop) says nothing about the keyboard: taking it off made a slid app look like the
      // keyboard had gone, and remembered keyboards far shorter than the real one.
      const kb = Math.max(0, Math.round(fullHeight() - h));
      const active = document.activeElement;
      const typing = isTextField(active);
      if (typing && !keyboardUp && shrankAt > focusAt && kb > 120 && plausibleKb(kb)) keyboardUp = true;
      if (typing && !keyboardUp && Date.now() < guessUntil) return; // still sliding up
      if (!typing || !keyboardUp || kb <= 120 || !plausibleKb(kb) || h < 200) {
        // No field, no keyboard that came up for it, or a size no keyboard has.
        close();
      } else {
        setVar('--kb', kb);
        setVar('--vvh', Math.round(h));
        followSlide();
        root.classList.add('kb-open');
        if (opensKeyboard(active) && Math.abs(kb - kbHeight) > 2) {
          kbHeight = kb;
          try { localStorage.setItem(KB_KEY, String(kb)); } catch { /* fine */ }
        }
      }
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update);

    // Is the page out of place with no keyboard to explain it? (iOS only.)
    const stuck = () => {
      if (!isIOS() || !isTouch() || isTextField(document.activeElement)) return false;
      const full = fullHeight();
      return full - window.innerHeight > 4 || full - vv.height > 4 || vv.offsetTop > 1;
    };
    let healing = false;
    let armed = true; // one round of steps each time it could have gone wrong, never a loop
    stuckCheck = () => {
      update();
      if (healing || !armed || !stuck()) return;
      healing = true;
      armed = false;
      const before = viewportFacts();
      let step = 0;
      const next = () => {
        const done = !stuck();
        if (done || step >= HEAL_STEPS.length || isTextField(document.activeElement)) {
          healing = false;
          update();
          reportStuck(done ? (step ? HEAL_STEPS[step - 1][0] : 'itself') : 'nothing', before);
          return;
        }
        try { HEAL_STEPS[step][1](); } catch { /* try the next one */ }
        step += 1;
        setTimeout(next, 180);
      };
      next();
    };
    sheetOpened = () => { armed = true; setTimeout(stuckCheck, 60); };
    const checkSoon = () => { armed = true; setTimeout(stuckCheck, 400); setTimeout(stuckCheck, 1000); };

    document.addEventListener('focusin', (e) => {
      if (isTextField(e.target) && !keyboardUp) focusAt = Date.now();
    }, true);
    document.addEventListener('focusout', () => setTimeout(() => {
      if (!isTextField(document.activeElement)) { guessUntil = 0; keyboardUp = false; checkSoon(); }
      update();
    }, 50));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkSoon(); });
    window.addEventListener('pageshow', checkSoon);

    // A tap on a field in a sheet: move the sheet up with the keyboard, like Messages, using the
    // keyboard's height from last time (or a typical iPhone one). The real size corrects it, and
    // if no keyboard comes (a field focused by code, a hardware keyboard) the sheet goes back.
    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!isIOS() || !isTouch() || window.innerWidth > 700 || !opensKeyboard(el) || !inOverlay(el)) return;
      if (root.classList.contains('kb-open')) return;
      const full = fullHeight();
      const kb = plausibleKb(kbHeight) ? kbHeight : Math.round(full * 0.4);
      if (full - kb < 200) return;
      guessUntil = Date.now() + 900;
      setVar('--kb', kb);
      setVar('--vvh', full - kb);
      followSlide();
      root.classList.add('kb-open');
      setTimeout(update, 950);
    });
    update();
  }

  // A message box that rides on the keyboard ([data-kb-dock]) never needs the page to move for it.
  // Focused by a tap, iOS slides the app up to show it; focused by us with preventScroll, it
  // doesn't. The tap itself is used up, or it would land on whatever has moved under the finger.
  let tapAt = null;
  document.addEventListener('touchstart', (e) => {
    tapAt = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
  }, { passive: true, capture: true });
  document.addEventListener('touchend', (e) => {
    const el = e.target;
    const at = tapAt;
    tapAt = null;
    if (!at || !e.cancelable || !isIOS() || !opensKeyboard(el) || el === document.activeElement || !el.closest('[data-kb-dock]')) return;
    const { clientX, clientY } = e.changedTouches[0];
    if (Math.hypot(clientX - at.x, clientY - at.y) > 10 || Date.now() - at.t > 500) return; // a drag or a long press
    e.preventDefault();
    el.focus({ preventScroll: true });
  }, { passive: false });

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
      const bar = isIOS() && root.classList.contains('kb-open') ? KB_BAR : 0;
      const bottom = (vv ? vv.height + vv.offsetTop : window.innerHeight) - bar;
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
let lockedY = 0;

/**
 * Pinning the page doesn't stop a finger: with the keyboard up iOS lets you drag the whole app up
 * and down from any part of a sheet that doesn't scroll by itself (a chat's header, its message
 * box, a short chat). While the page is locked, an up-or-down drag only ever scrolls a list.
 */
function holdPageStill() {
  let start = null;
  let hold = null; // decided on a drag's first move
  const scrolls = (el) => {
    for (let n = el; n instanceof Element && n !== document.body; n = n.parentElement) {
      if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) return true;
    }
    return false;
  };
  document.addEventListener('touchstart', (e) => {
    hold = null;
    start = pageLocks > 0 && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!start || pageLocks === 0) return;
    if (hold === null) {
      const dx = Math.abs(e.touches[0].clientX - start.x);
      const dy = Math.abs(e.touches[0].clientY - start.y);
      hold = dy >= dx && !scrolls(e.target); // sideways rows and sliders keep working
    }
    if (hold && e.cancelable) e.preventDefault();
  }, { passive: false });
}

function lockPage() {
  // A sheet is opening: if an earlier keyboard left the screen out of place, put it right now.
  sheetOpened();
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
  root.classList.toggle('standalone', isStandalone());
  root.classList.toggle('in-app', inApp()); // our own iPhone app (lib/iosApp.js)
  if (inApp()) openTappedReminders();
  if (isTouch()) root.classList.add('touch');
  if (isIOS()) root.classList.add('ios');
  stopZoom();
  watchKeyboard();
  if (isIOS()) holdPageStill();
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest(HAPTIC_TARGETS) : null;
    if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') haptic(el.matches('nav *, [role="tab"], [role="radio"], .seg-item, .ad-chip') ? 'select' : 'tap');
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

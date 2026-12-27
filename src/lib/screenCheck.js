import { APP_VERSION } from './version.js';
import { pageFromHash } from './crashReport.js';

/**
 * The app checks its own screen for faults and reports them to the bug log (docs/SCREEN_BUGS.md).
 *
 * scanScreen() looks only at boxes and styles. It never reads what a box says, so a report holds
 * the fault, the element (tag and class names), the page, sizes, version and style: no amounts,
 * names or typed text. A fault is sent only if a second look a moment later still finds it, and
 * never while the keyboard is up, a field is focused or something is still animating.
 */

const SLACK = 4; // px: rounding, glyph overhang
const MAX_ELEMENTS = 4000;
const SKIP = '[aria-hidden="true"], [data-no-screencheck], .sr-only, svg, .recharts-wrapper';
const CONTROLS = 'button, a[href], input, select, textarea, [role="button"], [role="tab"]';
const OVERLAYS = '[role="dialog"], [role="menu"], [role="listbox"]';

const css = (el) => getComputedStyle(el);
const scrolls = (v) => v === 'auto' || v === 'scroll';
const cuts = (v) => v === 'hidden' || v === 'clip';
const hasOwnText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());

/** "div.card > button.btn-primary": enough to find the element in the code, nothing typed by anyone. */
export function describe(el) {
  const parts = [];
  for (let n = el; n && n !== document.body && parts.length < 3; n = n.parentElement) {
    const classes = [...n.classList].filter((c) => /^[a-zA-Z][a-zA-Z0-9_-]{0,30}$/.test(c)).slice(0, 3);
    const role = n.getAttribute('role');
    parts.unshift(n.tagName.toLowerCase() + classes.map((c) => `.${c}`).join('') + (role && /^[a-z]+$/.test(role) ? `:${role}` : ''));
  }
  return parts.join('>').slice(-140);
}

function shown(el) {
  if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const r = el.getBoundingClientRect();
  return r.width > 1 && r.height > 1;
}

/** The nearest ancestor that scrolls or cuts off sideways: what spills inside it is its business. */
function sideClip(el) {
  for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const o = css(n).overflowX;
    if (scrolls(o) || cuts(o)) return n;
  }
  return null;
}

/** Inside something that can be scrolled up or down to bring it into view. */
function canScrollTo(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (scrolls(css(n).overflowY) && n.scrollHeight > n.clientHeight + 1) return true;
  }
  return false;
}

function textRects(el) {
  const range = document.createRange();
  const out = [];
  for (const node of el.childNodes) {
    if (node.nodeType !== 3 || !node.textContent.trim()) continue;
    range.selectNodeContents(node);
    out.push(...range.getClientRects());
  }
  return out;
}

/** Where the text can actually be seen: what its own box cuts off doesn't count. */
function seenRects(el) {
  if (css(el).overflowX === 'visible') return textRects(el);
  const box = el.getBoundingClientRect();
  return textRects(el).map((t) => ({
    left: Math.max(t.left, box.left), right: Math.min(t.right, box.right), top: t.top, bottom: t.bottom, height: t.height,
  }));
}

/**
 * Everything wrong with the screen as it stands now.
 * @returns {{ check: string, target: string, w: number, h: number, over: number }[]}
 */
export function scanScreen() {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const found = new Map();
  const add = (check, el, over) => {
    const target = el ? describe(el) : 'page';
    const r = el?.getBoundingClientRect();
    found.set(`${check}|${target}`, {
      check, target, w: Math.round(r?.width ?? vw), h: Math.round(r?.height ?? vh), over: Math.max(0, Math.round(over)),
    });
  };

  const all = [...document.body.querySelectorAll('*')].slice(0, MAX_ELEMENTS)
    .filter((el) => !el.closest(SKIP) && shown(el));

  // The page can be dragged sideways.
  const wider = document.documentElement.scrollWidth - vw;
  if (wider > 1) {
    const culprits = all.filter((el) => el.getBoundingClientRect().right > vw + 1 && !sideClip(el));
    const deepest = culprits.find((el) => !culprits.some((o) => o !== el && el.contains(o)));
    add('page-wider', deepest, wider);
  }

  for (const el of all) {
    const r = el.getBoundingClientRect();
    const style = css(el);
    const overlay = el.matches(OVERLAYS);

    // A button, field or menu partly past an edge of the screen. Fully outside is a parked drawer.
    if ((overlay || el.matches(CONTROLS)) && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh && !sideClip(el)) {
      const side = Math.max(r.right - vw, -r.left);
      if (side > SLACK) add('off-screen', el, side);
      else if (overlay && style.position !== 'static') {
        const tall = Math.max(-r.top, r.bottom - vh);
        if (tall > SLACK && !canScrollTo(el)) add('off-screen', el, tall);
      }
    }

    if (el.matches('input, textarea, select, option')) continue;
    const text = hasOwnText(el);
    const clamped = style.webkitLineClamp && style.webkitLineClamp !== 'none';
    const dots = style.textOverflow === 'ellipsis';

    // Text cut off with nothing to say there is more.
    if (text && !dots && !clamped && el.clientWidth > 8 && el.clientHeight > 8) {
      const x = el.scrollWidth - el.clientWidth;
      const y = el.scrollHeight - el.clientHeight;
      if (cuts(style.overflowX) && x > 2) add('clipped-text', el, x);
      else if (cuts(style.overflowY) && y > SLACK) add('clipped-text', el, y);
    }
    // Words spilling out of the button they label (an icon hanging into the padding is fine).
    if (el.matches(CONTROLS) && style.overflowX === 'visible' && !dots) {
      const words = [el, ...el.querySelectorAll('*')].filter((n) => hasOwnText(n) && css(n).overflowX === 'visible' && shown(n));
      const over = Math.max(0, ...words.flatMap(textRects).map((t) => Math.max(t.right - r.right, r.left - t.left)));
      if (over > SLACK) add('clipped-text', el, over);
    }
    // ...or cut off by the box around it.
    if (text && !dots) {
      const clip = sideClip(el);
      if (clip && cuts(css(clip).overflowX) && css(clip).textOverflow !== 'ellipsis') {
        const c = clip.getBoundingClientRect();
        const over = Math.max(0, ...textRects(el).filter((t) => t.left < c.right && t.right > c.left)
          .map((t) => Math.max(t.right - c.right, c.left - t.left)));
        if (c.width > 8 && over > SLACK) add('clipped-text', el, over);
      }
    }

    // Two pieces of text side by side or stacked that sit on top of each other.
    const next = el.nextElementSibling;
    if (text && next && !next.closest(SKIP) && hasOwnText(next) && shown(next)) {
      const flows = (s) => s.position === 'static' || s.position === 'relative';
      if (flows(style) && flows(css(next))) {
        for (const a of seenRects(el)) {
          for (const b of seenRects(next)) {
            const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (x > SLACK && y > Math.min(a.height, b.height) / 2) add('overlap', el, x);
          }
        }
      }
    }

    // In an open sheet, a control with something else on top of it that no scrolling will move.
    const dialog = el.closest('[role="dialog"]');
    if (dialog && el.matches(CONTROLS) && !canScrollTo(el)) {
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx > 0 && cx < vw && cy > 0 && cy < vh) {
        const hit = document.elementFromPoint(cx, cy);
        const same = hit && (el.contains(hit) || hit.contains(el) || hit.closest('label')?.contains(el));
        if (hit && !same && dialog.contains(hit)) add('covered', el, 0);
      }
    }
  }

  cardChecks(all, vw, add);
  underClock(all, add);

  const main = document.querySelector('main');
  if (main && shown(main) && !main.innerText.trim() && !main.querySelector('img, svg, canvas, input')) add('blank-page', main, 0);

  return [...found.values()].slice(0, 10);
}

const alpha = (color) => {
  if (!color || color === 'transparent') return 0;
  const parts = color.match(/[\d.]+%?/g) ?? [];
  const slash = color.includes('/') || color.startsWith('rgba');
  return slash ? parseFloat(parts.at(-1)) / (parts.at(-1).endsWith('%') ? 100 : 1) : 1;
};

/** A rounded box with its own surface, wide enough to read as one of the page's cards. */
function isCard(el, vw) {
  const r = el.getBoundingClientRect();
  if (r.width < Math.min(vw * 0.6, 420) || r.height < 60) return false;
  const s = css(el);
  if (s.position === 'fixed' || s.position === 'sticky' || parseFloat(s.borderTopLeftRadius) < 12) return false;
  return (parseFloat(s.borderTopWidth) > 0 && alpha(s.borderTopColor) > 0) || alpha(s.backgroundColor) > 0 || s.backgroundImage !== 'none';
}

/** Whether a canvas has anything drawn on it. */
function painted(canvas) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
    return false;
  } catch {
    return true; // can't look: don't accuse it
  }
}

const EMPTY_GAP = 220;
/** Cards pressed against each other, and cards with a big hole in them. */
function cardChecks(all, vw, add) {
  // A bar floating over the page is meant to overlap what's under it.
  const floats = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) if (/fixed|sticky/.test(css(n).position)) return true; return false; };
  const cards = all.filter((el) => isCard(el, vw) && !floats(el));
  const boxes = cards.map((el) => el.getBoundingClientRect());
  for (let i = 0; i < cards.length; i++) {
    for (let j = 0; j < cards.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if (i === j || cards[i].contains(cards[j]) || cards[j].contains(cards[i])) continue;
      const gap = b.top - a.bottom;
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      // Rows of one list share a border on purpose: only neighbours that are both free-standing.
      if (b.top > a.top && gap < 3 && gap > -40 && across > Math.min(a.width, b.width) / 2) add('touching', cards[j], -gap);
    }
  }

  for (const card of cards) {
    const inner = [...card.querySelectorAll('*')];
    if (inner.some((el) => isCard(el, vw))) continue; // judged one card at a time
    const spans = [];
    for (const el of inner) {
      let rects = null;
      if (el.tagName === 'CANVAS') rects = painted(el) ? [el.getBoundingClientRect()] : null;
      else if (el.matches('svg')) rects = el.querySelector('path, rect, circle, line, polyline, polygon, use') ? [el.getBoundingClientRect()] : null;
      else if (el.matches('img, video, input, select, textarea, button, progress, iframe')) rects = [el.getBoundingClientRect()];
      else if (hasOwnText(el) && !el.closest('svg')) rects = textRects(el);
      // Bars, dots and swatches: coloured boxes with nothing in them.
      else if (!el.firstElementChild && alpha(css(el).backgroundColor) > 0) rects = [el.getBoundingClientRect()];
      for (const t of rects ?? []) if (t.height > 0 && shown(el)) spans.push([t.top, t.bottom]);
    }
    const box = card.getBoundingClientRect();
    spans.sort((x, y) => x[0] - y[0]);
    let low = box.top;
    let hole = 0;
    for (const [top, bottom] of spans) { hole = Math.max(hole, top - low); low = Math.max(low, bottom); }
    hole = Math.max(hole, box.bottom - low);
    if (hole > EMPTY_GAP) add('empty-space', card, hole);
  }
}

/** The height of the strip the phone keeps for its clock (0 elsewhere). */
function clockHeight() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden';
  document.body.append(probe);
  const h = probe.offsetHeight;
  probe.remove();
  return h;
}

/** Scrolled text showing behind the clock, with nothing solid or blurred between them. */
function underClock(all, add) {
  const inset = clockHeight();
  if (inset < 20 || window.scrollY < inset || document.querySelector('[role="dialog"]')) return;
  const vw = document.documentElement.clientWidth;
  const backs = (s) => (s.position === 'fixed' || s.position === 'sticky')
    && (alpha(s.backgroundColor) > 0.5 || s.backgroundImage !== 'none' || (s.backdropFilter || s.webkitBackdropFilter || 'none') !== 'none');
  const covered = [document.documentElement, document.body, ...all].some((el) => [null, '::before', '::after'].some((pseudo) => {
    const s = getComputedStyle(el, pseudo);
    if (!backs(s) || (pseudo && s.content === 'none')) return false;
    const r = pseudo ? { top: parseFloat(s.top), height: parseFloat(s.height), width: parseFloat(s.width) } : el.getBoundingClientRect();
    return r.top <= 1 && r.top + r.height >= inset - 4 && r.width >= vw * 0.9;
  }));
  if (covered) return;
  const text = all.find((el) => hasOwnText(el) && textRects(el).some((t) => t.top < inset - 6 && t.bottom > 8));
  if (text) add('under-clock', null, inset); // one fault for the whole app, not one per line of text
}

/** After a tap on a row of section chips: did the highlight follow? */
export function chipStuck(button) {
  const row = button.closest('nav, [role="tablist"]');
  if (!row || !button.isConnected) return false;
  const on = (b) => b.getAttribute('aria-current') === 'true' || b.getAttribute('aria-current') === 'page' || b.getAttribute('aria-selected') === 'true';
  return !on(button) && [...row.querySelectorAll('button, [role="tab"], a')].some((b) => b !== button && on(b));
}

/** True while the screen is between states, so what it shows now proves nothing. */
export function unsettled() {
  if (document.visibilityState !== 'visible') return true;
  if (document.documentElement.classList.contains('kb-open')) return true;
  if (document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]')) return true;
  // Endless ones (spinners) and decoration (holiday snow) never settle and aren't transitions.
  return (document.getAnimations?.() ?? []).some((a) => a.playState === 'running'
    && Number.isFinite(a.effect?.getComputedTiming().endTime) && !a.effect.target?.closest?.('[aria-hidden="true"]'));
}

const KEY = 'fos.screenChecks';
const DAY = 24 * 3600 * 1000;
export const MAX_PER_DAY = 6;

/** The findings not already sent today for this version, within the day's limit. Records them. */
export function fresh(findings, page, now = Date.now(), store = globalThis.localStorage) {
  try {
    const raw = JSON.parse(store.getItem(KEY) || '[]');
    const recent = (Array.isArray(raw) ? raw : []).filter((r) => r && now - r.at < DAY);
    const out = [];
    for (const f of findings) {
      const sig = `${APP_VERSION}|${f.check}|${page}|${f.target}`;
      if (recent.length >= MAX_PER_DAY || recent.some((r) => r.sig === sig)) continue;
      recent.push({ sig, at: now });
      out.push(f);
    }
    if (out.length) store.setItem(KEY, JSON.stringify(recent));
    return out;
  } catch {
    return []; // no storage: stay quiet rather than send on every look
  }
}

/** Where the person is looking, for the report. */
export const screenFacts = () => ({
  style: document.documentElement.dataset.theme || '',
  mode: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  screen: `${window.innerWidth}x${window.innerHeight}`,
});

export function sendFindings(findings, page = pageFromHash(window.location.hash)) {
  const send = fresh(findings, page);
  if (!send.length) return;
  fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'bug',
      message: `[auto] Screen check: ${send.map((f) => f.check).join(', ')}`,
      page,
      version: APP_VERSION,
      auto: { ...screenFacts(), findings: send },
    }),
    keepalive: true,
  }).catch(() => { /* offline */ });
}

const SETTLE = 1500;
const GAP = 1200;
let installed = false;

export function installScreenChecks() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  let timer = 0;
  const idle = (fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 0));
  const key = (f) => `${f.check}|${f.target}`;

  let tries = 0;
  const look = () => idle(() => {
    try {
      // Still moving: try again shortly, a few times.
      if (unsettled()) { if (tries++ < 4) timer = setTimeout(look, SETTLE); return; }
      const page = pageFromHash(window.location.hash);
      const first = scanScreen();
      if (!first.length) return;
      timer = setTimeout(() => {
        if (unsettled() || pageFromHash(window.location.hash) !== page) return;
        const again = new Set(scanScreen().map(key));
        sendFindings(first.filter((f) => again.has(key(f))), page);
      }, GAP);
    } catch { /* a check must never break the app */ }
  });
  const soon = () => { clearTimeout(timer); tries = 0; timer = setTimeout(look, SETTLE); };

  for (const type of ['hashchange', 'resize', 'load']) window.addEventListener(type, soon);
  document.addEventListener('click', soon, true);
  // Some faults only show part-way down a page, so look again once scrolling stops.
  document.addEventListener('scroll', soon, { capture: true, passive: true });
  soon();

  // A section chip that was tapped but didn't light up.
  document.addEventListener('click', (e) => {
    const chip = e.target?.closest?.('nav button, [role="tab"]');
    if (!chip) return;
    const page = pageFromHash(window.location.hash);
    setTimeout(() => {
      if (pageFromHash(window.location.hash) !== page || !chipStuck(chip)) return;
      const r = chip.getBoundingClientRect();
      sendFindings([{ check: 'stuck-highlight', target: describe(chip), w: Math.round(r.width), h: Math.round(r.height), over: 0 }], page);
    }, 1800);
  }, true);

  // Tapped again and again with nothing happening: a button that looks alive and isn't.
  let taps = { el: null, n: 0, at: 0, changed: false };
  const watcher = new MutationObserver(() => { taps.changed = true; });
  document.addEventListener('click', (e) => {
    const el = e.target?.closest?.('button, a[href], [role="button"], [role="tab"]');
    if (!el || el.closest(SKIP)) return;
    const now = Date.now();
    if (taps.el !== el || now - taps.at > 2000) {
      taps = { el, n: 1, at: now, changed: false };
      watcher.disconnect();
      watcher.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      return;
    }
    taps.n += 1;
    if (taps.n !== 4) return;
    setTimeout(() => {
      watcher.disconnect();
      if (taps.el !== el || taps.changed || !el.isConnected) return;
      const r = el.getBoundingClientRect();
      sendFindings([{ check: 'dead-tap', target: describe(el), w: Math.round(r.width), h: Math.round(r.height), over: 0 }]);
    }, 600);
  }, true);
}

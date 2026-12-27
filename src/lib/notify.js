/**
 * The app's ONE notice system. Every short message (Saved, Undo, Update ready, What's new, sync
 * problems...) goes through notify(), and <Notices /> (components/ux/Notices.jsx), mounted once
 * at the app root, draws them docked above the tab bar. Don't build one-off toasts or banners:
 * call notify(). A problem caused by one specific control may stay inline next to that control.
 *
 * Framework-agnostic: a plain store with subscribe/current, so non-React code can use it too.
 *
 * @typedef {'done' | 'info' | 'error'} NoticeTone
 * @typedef {{ label: string, onClick: () => void }} NoticeAction
 * @typedef {{
 *   id?: string, title: string, text?: string, tone?: NoticeTone, icon?: string,
 *   action?: NoticeAction, onTap?: () => void, onClose?: () => void, duration?: number,
 * }} NoticeInput
 * @typedef {NoticeInput & { id: string, tone: NoticeTone, duration: number, stamp: number }} Notice
 */

export const MAX_NOTICES = 2;

/** How long a notice stays: longer when there's something to press or read. 0 = until dismissed. */
export function defaultDuration({ action, text, tone } = /** @type {any} */ ({})) {
  if (action) return 5000;
  if (text || tone === 'error') return 4500;
  return 2200;
}

/** @type {Notice[]} */
let notices = [];
const timers = new Map();
const listeners = new Set();
let seq = 0;

const emit = () => listeners.forEach((l) => l(notices));

function clearTimer(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
}

function startTimer(n) {
  clearTimer(n.id);
  if (n.duration > 0) timers.set(n.id, setTimeout(() => dismissNotice(n.id), n.duration));
}

/**
 * Show a notice. The same id replaces that notice in place (and restarts its timer) instead of
 * stacking. At most MAX_NOTICES show; a new one pushes the oldest out (its onClose runs),
 * but one with no countdown waits for the person, so those with a countdown go first.
 * @param {NoticeInput} input
 * @returns {string} the notice id
 */
export function notify(input) {
  seq += 1;
  const id = input.id ?? `n${seq}`;
  const n = /** @type {Notice} */ ({
    tone: 'done',
    ...input,
    id,
    duration: input.duration ?? defaultDuration(input),
    stamp: seq,
  });
  const i = notices.findIndex((x) => x.id === id);
  const dropped = [];
  if (i >= 0) {
    notices = notices.map((x) => (x.id === id ? n : x));
  } else {
    notices = [...notices, n];
    while (notices.length > MAX_NOTICES) {
      const out = notices.slice(0, -1).find((x) => x.duration > 0) ?? notices[0];
      notices = notices.filter((x) => x !== out);
      dropped.push(out);
    }
  }
  dropped.forEach((d) => clearTimer(d.id));
  startTimer(n);
  emit();
  dropped.forEach((d) => d.onClose?.());
  return id;
}

/** Take a notice away. Its onClose runs exactly once; dismissing again does nothing. */
export function dismissNotice(id) {
  const n = notices.find((x) => x.id === id);
  if (!n) return;
  clearTimer(id);
  notices = notices.filter((x) => x.id !== id);
  emit();
  n.onClose?.();
}

/** Stop a notice's countdown (a finger is on it). */
export function pauseNotice(id) {
  clearTimer(id);
}

/** Restart a notice's countdown with `ms` left. */
export function resumeNotice(id, ms) {
  const n = notices.find((x) => x.id === id);
  if (!n || !(n.duration > 0)) return;
  clearTimer(id);
  timers.set(id, setTimeout(() => dismissNotice(id), Math.max(ms, 1200)));
}

/** @param {(notices: Notice[]) => void} listener @returns {() => void} unsubscribe */
export function subscribeNotices(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentNotices() {
  return notices;
}

/** Tests only: start from nothing. */
export function resetNotices() {
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
  notices = [];
  emit();
}

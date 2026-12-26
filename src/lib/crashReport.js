import { APP_VERSION } from './version.js';

/**
 * When a screen crashes (a page's PageBoundary catches it, or an error nobody caught), send a
 * short report to the bug log in the admin panel (server/bugLog.js), like the screen checks in
 * screenCheck.js and native.js. Nobody has to write it up, and the owner sees the error and where.
 *
 * Only the error, the page, the app version and the style go out: never amounts, names or other
 * data. Kept quiet on purpose: one report per error per device a day, three a day at most, so a
 * crash loop can't fill the inbox (the server also caps feedback at 10 a day per account).
 * Needs the person to be signed in; before that /api/feedback refuses and nothing happens.
 */

const KEY = 'fos.crashReports';
const DAY = 24 * 3600 * 1000;
export const MAX_PER_DAY = 3;

/** Browser noise that is not a crash of ours. */
const IGNORE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i, // from another origin (extensions): no details to act on
  /AbortError/i,
];

const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Same error, same place → same signature, so repeats are counted once. */
export function crashSignature(error, where) {
  const msg = clean(error?.message ?? error, 160).replace(/\d+/g, '#');
  return `${where}|${clean(error?.name, 40)}|${msg}`;
}

/** Page id the server accepts (a-z only), from the hash route: '#/plan' → 'plan'. */
export function pageFromHash(hash = '') {
  const id = String(hash).replace(/^#\/?/, '').split(/[/?]/)[0].toLowerCase().replace(/[^a-z]/g, '');
  return (id || 'dashboard').slice(0, 20);
}

/**
 * The report text. The stack keeps only function and file names: built files carry no data.
 * @param {{ error: unknown, where: string, page: string, componentStack?: string, style?: string }} f
 */
export function crashMessage({ error, where, page, componentStack, style }) {
  const err = /** @type {any} */ (error);
  const name = clean(err?.name || 'Error', 40);
  const msg = clean(err?.message ?? err, 300) || '(no message)';
  const stack = clean(err?.stack, 700).replace(/https?:\/\/[^/\s)]+/g, '');
  const comp = componentStack
    ? clean(componentStack.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6).join(' < '), 300)
    : '';
  return [
    `[auto] Screen crashed (${where}) on ${page}: ${name}: ${msg}.`,
    `App ${APP_VERSION}${style ? `, ${style} style` : ''}.`,
    comp && `Inside: ${comp}.`,
    stack && `Stack: ${stack}`,
  ].filter(Boolean).join(' ').slice(0, 1900);
}

/** Decides whether this crash may be sent now, and records it if so. Exported for tests. */
export function allowReport(sig, now = Date.now(), store = globalThis.localStorage) {
  try {
    const raw = JSON.parse(store.getItem(KEY) || '[]');
    const recent = (Array.isArray(raw) ? raw : []).filter((r) => r && now - r.at < DAY);
    if (recent.length >= MAX_PER_DAY || recent.some((r) => r.sig === sig)) return false;
    store.setItem(KEY, JSON.stringify([...recent, { sig, at: now }]));
    return true;
  } catch {
    return false; // no storage: stay quiet rather than risk sending on every crash
  }
}

/** Where it broke: the error's name and the first functions and files in the stack. No messages. */
export function crashPlace(error) {
  const err = /** @type {any} */ (error);
  const frames = String(err?.stack ?? '').split('\n')
    .map((l) => /^\s*(?:at )?([\w.$<>]*)\s*[@(]?\s*\S*?\/([\w.-]+\.jsx?(?::\d+){0,2})\)?\s*$/.exec(l))
    .filter(Boolean).slice(0, 3)
    .map((m) => `${m[1] || 'anon'}@${m[2]}`);
  return [clean(err?.name || 'Error', 40), ...frames].join(' ').replace(/[^A-Za-z0-9_.:>@$<()\- ]/g, '').slice(0, 200);
}

/**
 * Sends one crash report if the limits allow it. Never throws.
 * @param {unknown} error
 * @param {{ where?: 'page' | 'app' | 'uncaught' | 'promise', componentStack?: string }} [opts]
 */
export function reportCrash(error, { where = 'page', componentStack } = {}) {
  try {
    const text = clean(/** @type {any} */ (error)?.message ?? error, 300);
    if (IGNORE.some((re) => re.test(text))) return false;
    const page = pageFromHash(window.location.hash);
    if (!allowReport(crashSignature(error, `${where}:${page}`))) return false;
    const style = document.documentElement.dataset.theme || '';
    fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bug',
        message: crashMessage({ error, where, page, componentStack, style }),
        page,
        version: APP_VERSION,
        auto: {
          style,
          mode: document.documentElement.classList?.contains('dark') ? 'dark' : 'light',
          screen: `${window.innerWidth}x${window.innerHeight}`,
          findings: [{ check: 'crash', target: crashPlace(error) }],
        },
      }),
      keepalive: true,
    }).catch(() => { /* offline: nothing to do */ });
    return true;
  } catch {
    return false;
  }
}

let installed = false;
/** Errors no PageBoundary caught: an event handler, a timer, a failed promise. */
export function installCrashReports() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => {
    // Failed <img>/<script> loads fire here too, with no error object: not crashes.
    if (!e.error && !e.message) return;
    reportCrash(e.error ?? e.message, { where: 'uncaught' });
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    // fetch failing offline is expected and handled by sync's own notices.
    if (r instanceof TypeError && /fetch|network|load failed/i.test(r.message)) return;
    reportCrash(r, { where: 'promise' });
  });
}

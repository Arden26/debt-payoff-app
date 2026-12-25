/**
 * Reading ahead, for people who turned on "Faster answers": the owner's AI server gets the money summary when the chat opens, so it has
 * read it before the first question (functions/api/ai.js, action 'warm'). One at a time, only when
 * the numbers changed or the server may have forgotten them. A failure is silent: the first answer
 * just takes the normal time.
 */
export const FORGETS_MS = 25 * 60 * 1000; // the server unloads after 30 minutes without a question
export const RETRY_AFTER_MS = 2 * 60 * 1000;
export const MAX_WAIT_MS = 35 * 1000;

let last = { key: '', until: 0 }; // what the server has read, and until when to believe it
let running = null;
let next = null;
let stop = null;

async function send(facts) {
  const key = JSON.stringify(facts);
  if (last.key === key && Date.now() < last.until) return;
  const control = new AbortController();
  stop = () => control.abort();
  const timer = setTimeout(stop, 90000);
  let warm = false;
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'warm', facts }),
      signal: control.signal,
    });
    warm = res.ok && Boolean((await res.json()).warm);
  } catch { /* the first answer takes the normal time */ } finally { clearTimeout(timer); }
  last = { key, until: Date.now() + (warm ? FORGETS_MS : RETRY_AFTER_MS) };
}

export function readAhead(facts) {
  next = facts; // changed again while one is running: only the newest is worth reading
  if (running || !navigator.onLine) return;
  running = (async () => {
    while (next) {
      const facts = next;
      next = null;
      await send(facts);
    }
    running = null;
  })();
}

/** Resolves when the read in progress is done (at most MAX_WAIT_MS), or null when there's none. */
export const readingAhead = () => running && Promise.race([running, new Promise((r) => setTimeout(r, MAX_WAIT_MS))]);

/** Signing out or turning it off: stop, and forget what was read. */
export function forgetReadAhead() {
  next = null;
  stop?.();
  last = { key: '', until: 0 };
}

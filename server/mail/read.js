/** Read a mailbox's new bank alerts, over IMAP or the Gmail API. Both return parsed items. */
import { openImap, MailError } from './imap.js';
import { readMessage } from './mime.js';
import { explainAlert, senderDomain, SENDERS } from './alerts.js';

const FIRST_LOOK_MS = 86400000; // on connecting, the last day: older purchases are the bank sync’s job
const MAX_PER_SYNC = 25;
const MAX_BYTES = 200000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

async function itemId(msg, fallback) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(msg.messageId || fallback));
  return `em_${[...new Uint8Array(hash)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Counts only, never anything from a mail. */
export const newStats = () => ({ bank: 0, read: 0, skipped: {}, from: {} });
const count = (into, key) => { into[key] = (into[key] || 0) + 1; };

export async function toItem(raw, fallback, now = Date.now(), stats = newStats()) {
  const msg = readMessage(raw);
  const { alert, skip } = explainAlert(msg);
  if (skip === 'sender') return null;
  stats.bank += 1;
  count(stats.from, senderDomain(msg.from));
  if (!alert) { count(stats.skipped, skip); return null; }
  stats.read += 1;
  return { ...alert, id: await itemId(msg, fallback), at: Math.min(msg.date || now, now) };
}

const LOOKBACK_DAYS = 30;
const imapDate = (ms) => { const d = new Date(ms); return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };

/**
 * New alerts since `cursor` ({ uidValidity, lastUid }) → { items, cursor }. `socket` is an open
 * TLS connection to the provider's IMAP port.
 */
export async function readImap(socket, { user, password, cursor, now = Date.now(), lookback = false }) {
  const imap = await openImap(socket);
  try {
    await imap.login(user, password);
    const box = await imap.examine('INBOX');
    const known = cursor?.lastUid && cursor.uidValidity === box.uidValidity;
    const found = await imap.search(known ? `UID ${cursor.lastUid + 1}:*` : `SINCE ${imapDate(now - FIRST_LOOK_MS)}`);
    // "n:*" also returns the newest message when nothing is newer than n.
    const fresh = found.filter((u) => !known || u > cursor.lastUid).sort((a, b) => a - b);
    const batch = fresh.slice(0, 200);
    const heads = await imap.fetch(batch, 'BODY.PEEK[HEADER.FIELDS (FROM)]');
    const fromBank = heads.filter((h) => senderDomain(readMessage(h.data).from)).map((h) => h.uid);
    const wanted = fromBank.slice(0, MAX_PER_SYNC);
    const items = [];
    const stats = newStats();
    // Once: how many mails each bank sent lately (nothing is added from these).
    if (lookback) {
      stats.lately = {};
      // A server that can't search this way just goes without the count.
      try {
        for (const domain of Object.keys(SENDERS)) {
          const n = (await imap.search(`SINCE ${imapDate(now - LOOKBACK_DAYS * 86400000)} FROM "${domain}"`)).length;
          if (n) stats.lately[domain] = n;
        }
      } catch { /* reading new mail matters more */ }
    }
    // One at a time keeps each response small.
    for (const uid of wanted) {
      for (const m of await imap.fetch([uid], `BODY.PEEK[]<0.${MAX_BYTES}>`)) {
        const item = await toItem(m.data, `${user}:${box.uidValidity}:${uid}`, now, stats);
        if (item) items.push(item);
      }
    }
    // Stop the cursor where reading stopped, so a big backlog is finished next time.
    const last = fromBank.length > wanted.length ? wanted.at(-1) : batch.at(-1);
    const lastUid = last ?? (known ? cursor.lastUid : Math.max(0, box.uidNext - 1));
    return { items, stats, cursor: { uidValidity: box.uidValidity, lastUid } };
  } finally {
    await imap.close();
  }
}

const b64url = (s) => atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/'));

/** The same through the Gmail API (Google sign-in). `cursor` is { since }. */
export async function readGmail(accessToken, { cursor, now = Date.now(), fetchImpl = fetch }) {
  const api = async (path) => {
    const res = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (res.status === 401 || res.status === 403) throw new MailError('bad_login');
    if (!res.ok) throw new MailError('server');
    return res.json();
  };
  const since = cursor?.since || now - FIRST_LOOK_MS;
  const q = `in:inbox after:${Math.floor(since / 1000)} from:(${Object.keys(SENDERS).join(' OR ')})`;
  const list = await api(`messages?maxResults=${MAX_PER_SYNC}&q=${encodeURIComponent(q)}`);
  const items = [];
  const stats = newStats();
  for (const { id } of list.messages || []) {
    const m = await api(`messages/${encodeURIComponent(id)}?format=raw`);
    const item = await toItem(b64url(m.raw).slice(0, MAX_BYTES), id, now, stats);
    if (item) items.push(item);
  }
  // An hour of overlap: late deliveries are caught, and ids stop repeats.
  return { items, stats, cursor: { since: now - 3600000 } };
}

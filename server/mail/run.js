/**
 * The background read (every few minutes, from workers/reminders): each connected mailbox is
 * checked with the app closed, and a new alert is announced on the person's devices if they
 * turned notifications on. The app adds it to the money when it's next open.
 */
import { syncLink, hasSealKey } from './sync.js';
import { ensureMailSchema } from './store.js';
import { notifyUser } from '../push.js';

const MIN_GAP_MS = 4 * 60 * 1000;
const MAX_LINKS = 6; // keeps one run well inside the free plan's limits
const money = (n) => `$${n.toFixed(2)}`;

export function alertMessage(items) {
  const one = items.length === 1 ? items[0] : null;
  if (!one) return { title: `${items.length} new bank alerts`, body: 'Open FinanceOS to add them.', tag: 'email-alert', url: '/#/transactions' };
  const what = one.type === 'income' ? `${money(one.amount)} in` : one.type === 'reversal' ? `${money(one.amount)} reversed` : `${money(one.amount)} spent`;
  return { title: what, body: one.merchant, tag: `email-${one.id}`, url: '/#/transactions' };
}

export async function runMail(env, { openSocket, fetchImpl = fetch, now = Date.now() }) {
  const db = env.USAGE_DB;
  if (!hasSealKey(env)) return { error: 'not_configured' };
  await ensureMailSchema(db);
  // The longest-unread first, so everyone gets a turn.
  const { results = [] } = await db.prepare(
    `SELECT m.* FROM mail_links m JOIN users u ON u.id = m.user_id
     WHERE COALESCE(m.last_sync, 0) <= ? AND COALESCE(m.error, '') != 'bad_login' ORDER BY m.last_sync LIMIT ?`,
  ).bind(now - MIN_GAP_MS, MAX_LINKS).all();
  const out = { mailboxes: 0, alerts: 0, delivered: 0 };
  for (const link of results) {
    out.mailboxes += 1;
    const fresh = await syncLink({ env, link, openSocket, fetchImpl, now });
    if (!fresh.length) continue;
    out.alerts += fresh.length;
    try {
      out.delivered += await notifyUser(env, link.user_id, alertMessage(fresh), { fetchImpl });
    } catch { /* no notifications set up: the app still adds it */ }
  }
  return out;
}

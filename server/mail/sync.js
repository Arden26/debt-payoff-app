/** Read connected mailboxes: when the app asks (api.js) and in the background (run.js). */
import { seal, unseal } from '../simplefin.js';
import { providerFor } from './providers.js';
import { readImap, readGmail } from './read.js';
import { MailError } from './imap.js';
import { accessToken } from './google.js';
import { addItems, addStats, linkStats, markSync } from './store.js';

export const sealKey = (env) => ({ SIMPLEFIN_TOKEN_KEY: env.MAIL_TOKEN_KEY || env.SIMPLEFIN_TOKEN_KEY, SUPABASE_KEY: env.SUPABASE_KEY });
export const hasSealKey = (env) => Boolean(env.MAIL_TOKEN_KEY || env.SIMPLEFIN_TOKEN_KEY || env.SUPABASE_KEY);
const scopeOf = (userId) => `mail:${userId}`;
export const lockSecret = (env, userId, value) => seal(sealKey(env), scopeOf(userId), value);

/** Reads one mailbox and saves what it found. Returns the alerts not seen before. */
export async function syncLink({ env, link, openSocket, fetchImpl = fetch, now = Date.now() }) {
  const db = env.USAGE_DB;
  const { user_id: userId, address } = link;
  try {
    const secret = await unseal(sealKey(env), scopeOf(userId), link.secret);
    const cursor = link.cursor ? JSON.parse(link.cursor) : null;
    const old = linkStats(link);
    const { items, stats, cursor: next } = link.kind === 'google'
      ? await readGmail(await accessToken(env, secret, fetchImpl), { cursor, now, fetchImpl })
      : await readImap(openSocket(providerFor(address).host), { user: address, password: secret, cursor, now, lookback: !old });
    const fresh = await addItems(db, userId, items, now);
    await markSync(db, userId, address, { cursor: next, stats: addStats(old, stats, items, now) }, now);
    return fresh;
  } catch (err) {
    await markSync(db, userId, address, { error: err instanceof MailError ? err.code : 'server' }, now);
    return [];
  }
}

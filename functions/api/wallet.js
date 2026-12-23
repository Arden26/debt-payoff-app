/**
 * Apple Pay taps, from the app's side. Signed-in only (_middleware.js).
 *
 * GET  /api/wallet               → { on, since, lastUsed, taps: [...] } (taps not added yet)
 * POST /api/wallet { action: 'key' }          → { key } a new tap key (shown once; replaces the old)
 *      /api/wallet { action: 'off' }          removes the key, so the shortcut stops working
 *      /api/wallet { action: 'claim', ids }   these taps are in the data now
 */
import { claimTaps, createKey, ensureWalletSchema, keyStatus, removeKey, unclaimedTaps } from '../../server/walletTaps.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data }) {
  const userId = data.account.userId;
  const db = env.USAGE_DB;
  await ensureWalletSchema(db);

  if (request.method === 'GET') {
    const status = await keyStatus(db, userId);
    return json({ ...status, taps: await unclaimedTaps(db, userId) });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const text = await request.text();
  if (text.length > 16384) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  if (body?.action === 'key') return json({ key: await createKey(db, userId) });
  if (body?.action === 'off') {
    await removeKey(db, userId);
    return json({ ok: true });
  }
  if (body?.action === 'claim') return json({ ok: true, claimed: await claimTaps(db, userId, body.ids) });
  return json({ error: 'bad_action' }, 400);
}

/**
 * POST /api/wallet-tap — called by the iPhone Shortcut each time an Apple Pay card is tapped.
 * No cookie: the account's tap key comes in `Authorization: Bearer <key>` (_middleware.js lets
 * this one path through). Body: { amount, merchant, card, raw } as the shortcut sends them.
 * Always answers small JSON; a tap with no usable amount is skipped, not an error, so the
 * shortcut never shows a failure on the phone for it.
 */
import { addTap, ensureWalletSchema, noteSkipped, readTap, userForKey } from '../../server/walletTaps.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!env.USAGE_DB) return json({ error: 'not_configured' }, 503);
  const auth = request.headers.get('Authorization') || '';
  const key = auth.replace(/^Bearer\s+/i, '').trim();

  const text = await request.text();
  if (text.length > 4096) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text || '{}'); } catch { return json({ error: 'bad_json' }, 400); }

  await ensureWalletSchema(env.USAGE_DB);
  const userId = await userForKey(env.USAGE_DB, key);
  if (!userId) return json({ error: 'auth' }, 401);

  const tap = readTap(body);
  if (!tap) {
    await noteSkipped(env.USAGE_DB, userId, body);
    return json({ ok: true, skipped: 'no_amount' });
  }
  const res = await addTap(env.USAGE_DB, userId, tap);
  if (res.error) return json({ error: res.error }, 429);
  return json({ ok: true });
}

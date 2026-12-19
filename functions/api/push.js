/**
 * Reminders on this device when the app is closed (Web Push). Signed-in only (_middleware.js).
 *
 * GET  /api/push?endpoint=…   → { configured, publicKey, subscribed }
 * POST /api/push { action: 'subscribe', subscription, tz }
 *      /api/push { action: 'unsubscribe', endpoint }
 *      /api/push { action: 'test', endpoint? }   sends "Reminders are on" now
 */
import { hasSubscription, removeSubscription, saveSubscription, sendTest } from '../../server/push.js';
import { vapidFrom } from '../../server/webpush.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data }) {
  const userId = data.account.userId;
  const vapid = vapidFrom(env);

  if (request.method === 'GET') {
    const endpoint = new URL(request.url).searchParams.get('endpoint');
    const subscribed = vapid && endpoint ? await hasSubscription(env.USAGE_DB, userId, endpoint) : false;
    return json({ configured: Boolean(vapid), publicKey: vapid?.publicKey || null, subscribed });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const text = await request.text();
  if (text.length > 4096) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  if (body?.action === 'unsubscribe') {
    await removeSubscription(env.USAGE_DB, userId, body.endpoint);
    return json({ ok: true });
  }
  if (!vapid) return json({ error: 'not_configured' }, 503);
  if (body?.action === 'subscribe') {
    const error = await saveSubscription(env.USAGE_DB, userId, body.subscription, body.tz);
    if (error) return json({ error }, 400);
    // Keep the reminders clock wound (workers/reminders): sets its alarm if none is set.
    try { await env.REMINDERS?.fetch('https://reminders/ensure'); } catch { /* the clock keeps itself going */ }
    return json({ ok: true });
  }
  if (body?.action === 'test') {
    const result = await sendTest(env, userId, typeof body.endpoint === 'string' ? body.endpoint : null);
    return json(result, result.error ? (result.error === 'no_device' ? 404 : 502) : 200);
  }
  return json({ error: 'bad_action' }, 400);
}

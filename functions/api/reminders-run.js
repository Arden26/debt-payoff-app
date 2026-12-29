/**
 * POST /api/reminders-run — one reminder run (server/push.js runReminders).
 * Called every 30 minutes by the financeos-reminders Worker (workers/reminders), not by people:
 * it needs `Authorization: Bearer <REMINDERS_CRON_SECRET>`, and _middleware.js lets it through
 * without a sign-in for that reason only.
 */
import { runReminders } from '../../server/push.js';
import { tryDoorScreen } from '../../server/doorScreen.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

/** Constant-time string compare (the secret is never leaked by timing). */
export async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(String(s)))));
  const ua = new Uint8Array(x);
  const ub = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const secret = env.REMINDERS_CRON_SECRET;
  const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!secret || secret.length < 32 || !given || !(await sameSecret(given, secret))) return json({ error: 'auth' }, 401);
  if (!env.USAGE_DB) return json({ error: 'not_configured' }, 503);
  const result = await runReminders(env);
  const doorScreen = await tryDoorScreen(env); // docs/DOOR_SCREEN.md
  return json({ ...result, doorScreen }, result.error ? 503 : 200);
}

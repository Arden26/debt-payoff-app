/**
 * POST /api/mail-run — one background read of bank alert emails (server/mail/run.js). Called by
 * the financeos-reminders Worker, not by people: it needs the same secret as reminders-run.
 */
// @ts-ignore: built into the Workers runtime, no types installed
import { connect } from 'cloudflare:sockets';
import { runMail } from '../../server/mail/run.js';
import { sameSecret } from './reminders-run.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const secret = env.REMINDERS_CRON_SECRET;
  const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!secret || secret.length < 32 || !given || !(await sameSecret(given, secret))) return json({ error: 'auth' }, 401);
  if (!env.USAGE_DB) return json({ error: 'not_configured' }, 503);
  const result = await runMail(env, {
    openSocket: (host) => connect({ hostname: host, port: 993 }, { secureTransport: 'on', allowHalfOpen: false }),
  });
  return json(result, result.error ? 503 : 200);
}

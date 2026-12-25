/**
 * Agent apps, from the app's side (Settings → Agent apps). Signed-in only (_middleware.js).
 *
 * GET  /api/agents                              → { allowed, apps: [{ id, name, connectedAt, lastUsed }] }
 * POST /api/agents { action: 'link' }           → { ticket } one-tap sign-in for the connector (server/connector.js)
 *      /api/agents { action: 'disconnect', id } that app stops working right away
 *
 * Only the owner can connect for now, like the Worker's MCP_ALLOWED_USER_IDS.
 */
import { isOwner } from '../../server/auth.js';
import { createLink, listApps, removeApp } from '../../server/connector.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data }) {
  const { account } = data;
  const db = env.USAGE_DB;
  const allowed = isOwner(env, account);

  if (request.method === 'GET') return json({ allowed, apps: allowed ? await listApps(db, account.userId) : [] });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const text = await request.text();
  if (text.length > 1024) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  if (body?.action === 'disconnect' && typeof body.id === 'string') {
    await removeApp(db, account.userId, body.id);
    return json({ ok: true, apps: await listApps(db, account.userId) });
  }
  if (!allowed) return json({ error: 'not_allowed' }, 403);
  if (body?.action === 'link') return json({ ticket: await createLink(db, account.userId, 'ticket') });
  return json({ error: 'bad_action' }, 400);
}

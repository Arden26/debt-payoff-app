/**
 * Admin only.
 * GET  /api/admin → { accounts: [{ email, role, created_at }], invites: [{ email, created_at }] }
 * POST /api/admin { action: 'invite' | 'uninvite', email }
 */
import { normalizeEmail, validEmail } from '../../server/auth.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data }) {
  if (data.account?.role !== 'admin') return json({ error: 'forbidden' }, 403);
  const db = env.USAGE_DB;

  if (request.method === 'GET') {
    const accounts = await db.prepare('SELECT email, username, role, created_at FROM users ORDER BY created_at').all();
    const invites = await db.prepare('SELECT email, created_at FROM invites ORDER BY created_at').all();
    return json({ accounts: accounts.results, invites: invites.results });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let body;
  try { body = JSON.parse(await request.text()); } catch { return json({ error: 'bad_json' }, 400); }
  const email = normalizeEmail(body?.email);
  if (!validEmail(email)) return json({ error: 'bad_email' }, 400);

  if (body.action === 'invite') {
    const exists = await db.prepare('SELECT 1 AS x FROM users WHERE email = ?1').bind(email).first();
    if (exists) return json({ error: 'exists' }, 409);
    await db.prepare('INSERT INTO invites (email, created_at) VALUES (?1, ?2) ON CONFLICT DO NOTHING').bind(email, Date.now()).run();
    return json({ ok: true });
  }
  if (body.action === 'uninvite') {
    await db.prepare('DELETE FROM invites WHERE email = ?1').bind(email).run();
    return json({ ok: true });
  }
  return json({ error: 'bad_action' }, 400);
}

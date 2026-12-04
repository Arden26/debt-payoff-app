/**
 * GET /api/backups          → { backups: [{ day, createdAt, size }] } (newest first)
 * GET /api/backups?day=…    → { data } for that day's backup
 * The signed-in account's own backups only (see _middleware.js and server/backups.js).
 */
import { listBackups, readBackup } from '../../server/backups.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequestGet({ request, env, data: ctx }) {
  const sessionId = ctx.account?.sessionId;
  if (!sessionId) return json({ error: 'auth' }, 401);
  const day = new URL(request.url).searchParams.get('day');
  try {
    if (!day) return json({ backups: await listBackups(env.USAGE_DB, sessionId) });
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(day)) return json({ error: 'bad_day' }, 400);
    const data = await readBackup(env.USAGE_DB, sessionId, day);
    return data ? json({ data }) : json({ error: 'not_found' }, 404);
  } catch {
    return json({ error: 'db' }, 503);
  }
}

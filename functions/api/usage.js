/**
 * POST /api/usage { counts: { 'page:budget': 2, 'add:quick': 1, … } }
 * Counts which parts of the app the signed-in account used today. Only names from the fixed
 * list in server/usage.js are kept; no amounts or other data are accepted.
 */
import { recordUsage } from '../../server/usage.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const text = await request.text();
  if (text.length > 4096) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  try {
    const kept = await recordUsage(env.USAGE_DB, data.account.userId, body?.counts);
    return json({ ok: true, kept });
  } catch {
    return json({ error: 'db' }, 503);
  }
}

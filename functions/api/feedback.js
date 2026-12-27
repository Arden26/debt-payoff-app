/**
 * POST /api/feedback { kind: 'bug' | 'idea' | 'other', message, page?, version? }
 * Any signed-in account can report a problem or suggest something; the owner reads it in the
 * admin panel. Up to 10 a day per account.
 * With `auto` (crashes and screen checks) the report goes to the bug log instead (server/bugLog.js).
 */
import { addFeedback } from '../../server/usage.js';
import { recordBugs, fireIfDue } from '../../server/bugLog.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data, waitUntil }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const text = await request.text();
  if (text.length > 8192) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  // What the app noticed by itself goes to the bug log, not the inbox people write to.
  if (body?.auto) {
    const kept = await recordBugs(env.USAGE_DB, body);
    if (kept) {
      const push = fireIfDue(env.USAGE_DB, Date.now(), fetch, undefined, env).catch(() => {});
      if (waitUntil) waitUntil(push); else await push;
    }
    return json({ ok: true });
  }
  const result = await addFeedback(env.USAGE_DB, data.account.userId, body);
  if (result.error) return json(result, result.error === 'too_many' ? 429 : 400);
  return json({ ok: true, id: result.id });
}

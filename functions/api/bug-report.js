/**
 * POST /api/bug-report { reports: [{ page, version, auto }] } with X-Tester-Key: what the tester on
 * the Mac mini found walking the app with made-up data (tester/, docs/SCREEN_BUGS.md). Goes in the
 * same bug log as the app's own reports, and on to Claude the same way.
 */
import { isTester, recordBugs, testerRan, fireIfDue } from '../../server/bugLog.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, waitUntil }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const db = env.USAGE_DB;
  if (!db || !(await isTester(db, request.headers.get('X-Tester-Key')))) return json({ error: 'auth' }, 401);
  const text = await request.text();
  if (text.length > 65536) return json({ error: 'too_long' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
  let kept = 0;
  for (const report of (Array.isArray(body?.reports) ? body.reports : []).slice(0, 40)) {
    kept += await recordBugs(db, report, Date.now(), undefined, { trusted: true });
  }
  await testerRan(db);
  const push = fireIfDue(db, Date.now(), fetch, undefined, env).catch(() => {});
  if (waitUntil) waitUntil(push); else await push;
  return json({ ok: true, kept });
}

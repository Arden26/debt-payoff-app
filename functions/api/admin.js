/**
 * Owner only (admin role or the ADMIN_EMAIL account). Checked here on every request, not just
 * by hiding the panel in the app.
 * GET  /api/admin → totals, 30-day series, top features, accounts (no financial data), invites, feedback
 * POST /api/admin { action: 'invite' | 'uninvite', email }
 * POST /api/admin { action: 'invite_link' } → { url, expiresAt }: a one-time link that lets one
 *      person create an account with any email (server/inviteLinks.js)
 * POST /api/admin { action: 'invite_link_revoke', id }
 * POST /api/admin { action: 'signup_mode', mode: 'invite' | 'approval' | 'open' }
 * POST /api/admin { action: 'trailhead_notice', on }  (tell people once that they can connect Trailhead)
 * POST /api/admin { action: 'request_approve' | 'request_decline', email }  (people asking to join)
 * POST /api/admin { action: 'feedback_status', id, status: 'new' | 'read' | 'done' }
 * POST /api/admin { action: 'feedback_delete', id }
 * POST /api/admin { action: 'access', email, feature: 'assistant' | 'cloud' | 'plaid', on }  (server/access.js)
 * POST /api/admin { action: 'reset_link', email } → { url }: a one-time password reset link for
 *      that account (never the owner's own), valid 24 hours, for the owner to send them (server/passwordReset.js)
 * POST /api/admin { action: 'ai_server_test' | 'ai_server_off' }: test Arden's own AI server with a
 *      made-up question and switch to it if the answer is right, or switch back (server/aiRoute.js)
 * The GET also carries `safety`: which kind of database key the server holds and whether reset
 * emails are set up (never the key itself).
 */
import { normalizeEmail, validEmail } from '../../server/auth.js';
import { OWNER_LINK_HOURS, createResetToken, resetUrl, emailConfigured } from '../../server/passwordReset.js';
import { createInviteLink, listInviteLinks, revokeInviteLink, inviteUrl } from '../../server/inviteLinks.js';
import { approveRequest, declineRequest, getSignupMode, listRequests, setSignupMode } from '../../server/signupAccess.js';
import { noticeOn, reportStatus, setNotice, trailheadReady } from '../../server/trailhead.js';
import { supabaseKeyKind } from '../../server/dataSafety.js';
import { supabaseUse } from '../../server/supabaseUse.js';
import { serverStatus, serverReady, testServer, switchServerOff } from '../../server/aiRoute.js';
import { isOwner, adminOverview, setFeedbackStatus, deleteFeedback, recordAuthEvent } from '../../server/usage.js';
import { setAccess } from '../../server/access.js';
import { bugOverview, connectFixer, disconnectFixer, testFixer, fireIfDue, setBugStatus } from '../../server/bugLog.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function onRequest({ request, env, data, waitUntil }) {
  if (!isOwner(env, data.account)) return json({ error: 'forbidden' }, 403);
  const db = env.USAGE_DB;

  if (request.method === 'GET') {
    const safety = { dbKey: supabaseKeyKind(env.SUPABASE_KEY), resetEmail: emailConfigured(env), use: await supabaseUse(db) };
    return json({ ...(await adminOverview(db, Date.now(), env)), inviteLinks: await listInviteLinks(db), signupMode: await getSignupMode(db), requests: await listRequests(db), safety, trailhead: trailheadReady(env) ? { notice: await noticeOn(db) } : null, aiServer: await serverStatus(env, db), bugLog: await bugOverview(db) });
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let body;
  try { body = JSON.parse(await request.text()); } catch { return json({ error: 'bad_json' }, 400); }

  if (body?.action === 'feedback_status') {
    return (await setFeedbackStatus(db, body.id, body.status)) ? json({ ok: true }) : json({ error: 'bad_status' }, 400);
  }
  if (body?.action === 'feedback_delete') {
    return (await deleteFeedback(db, body.id)) ? json({ ok: true }) : json({ error: 'bad_id' }, 400);
  }

  if (body?.action === 'bug_status') {
    return (await setBugStatus(db, body.sig, body.status, body.version)) ? json({ ok: true }) : json({ error: 'bad_status' }, 400);
  }
  if (body?.action === 'bug_connect') {
    return (await connectFixer(db, body.url, body.token)) ? json({ ok: true }) : json({ error: 'bad_connection' }, 400);
  }
  if (body?.action === 'bug_disconnect') { await disconnectFixer(db); return json({ ok: true }); }
  if (body?.action === 'bug_test') {
    const result = await testFixer(db);
    return result.ok ? json(result) : json({ error: 'test_failed' }, 502);
  }
  if (body?.action === 'bug_send') return json({ ok: true, ...(await fireIfDue(db, Date.now(), fetch, undefined, env)) });

  if (body?.action === 'ai_server_test') {
    if (!serverReady(env)) return json({ error: 'not_configured' }, 409);
    const result = await testServer(env, db);
    return result.ok ? json({ ok: true }) : json({ error: 'test_failed' }, 502);
  }
  if (body?.action === 'ai_server_off') { await switchServerOff(db); return json({ ok: true }); }

  if (body?.action === 'invite_link') {
    const { token, expiresAt } = await createInviteLink(db);
    return json({ ok: true, url: inviteUrl(new URL(request.url).origin, token), expiresAt });
  }
  if (body?.action === 'invite_link_revoke') { await revokeInviteLink(db, body.id); return json({ ok: true }); }

  if (body?.action === 'signup_mode') {
    if (!(await setSignupMode(db, body.mode))) return json({ error: 'bad_mode' }, 400);
    const report = reportStatus(env, db); // Trailhead shows who can join
    if (waitUntil) waitUntil(report); else await report;
    return json({ ok: true });
  }

  if (body?.action === 'trailhead_notice') { await setNotice(db, body.on === true); return json({ ok: true }); }

  const email = normalizeEmail(body?.email);
  if (!validEmail(email)) return json({ error: 'bad_email' }, 400);

  if (body.action === 'request_decline') { await declineRequest(db, email); return json({ ok: true }); }
  if (body.action === 'request_approve') {
    const user = await approveRequest(db, env, email);
    if (!user) return json({ error: 'no_request' }, 404);
    await recordAuthEvent(db, user.id, 'signup');
    return json({ ok: true });
  }
  if (body.action === 'access') {
    return (await setAccess(db, email, body.feature, body.on === true)) ? json({ ok: true }) : json({ error: 'bad_feature' }, 400);
  }

  if (body.action === 'reset_link') {
    const user = await db.prepare('SELECT id, email, role FROM users WHERE email = ?1').bind(email).first();
    if (!user) return json({ error: 'no_account' }, 404);
    // Otherwise an open session (or a borrowed phone) could take the owner's account over for good.
    if (isOwner(env, user)) return json({ error: 'owner_account' }, 403);
    const token = await createResetToken(db, user.id, OWNER_LINK_HOURS * 3600000);
    return json({ ok: true, url: resetUrl(new URL(request.url).origin, token) });
  }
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

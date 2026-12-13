/**
 * POST /api/teller — bank connections through Teller (read-only, Plaid-like Connect window).
 * Open to every signed-in account: Teller's development tier is free (100 bank logins in total).
 * Body: { action, ... }
 *
 *   config                                 → { applicationId, environment, cap, used, remaining }
 *   save    { accessToken, enrollmentId, institution } → { linkId, institution }
 *   sync    { linkId }                     → { added, modified, removed, accounts }
 *   remove  { linkId }                     → { ok }
 *
 * Needs TELLER_APP_ID (and optional TELLER_ENV) plus the TELLER_PROXY service binding to the
 * `financeos-teller` Worker, which holds Teller's client certificate. Access tokens are stored
 * encrypted in D1 and never sent to the browser again.
 */
import {
  tellerConfigured, tellerEnv, tellerGet, TellerError, needsRelink, syncEnrollment, MAX_ENROLLMENTS_PER_SCOPE,
  ensureSchema, countEnrollments, countAllEnrollments, findByEnrollment, saveEnrollment, getEnrollment,
  markGood, deleteEnrollment, seal, unseal, tellerScope,
} from '../../server/teller.js';
import { limitStatus, countNew } from '../../server/bankLimits.js';

const MAX_BODY = 8 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const isLinkId = (v) => typeof v === 'string' && /^[a-f0-9]{8,64}$/.test(v);
const isTellerId = (v) => typeof v === 'string' && /^[\w-]{4,100}$/.test(v);

export async function onRequestPost({ request, env, data: ctx }) {
  if (!tellerConfigured(env) || !env.USAGE_DB) return json({ error: 'not_configured' }, 503);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  const sessionId = ctx.account?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length < 6 || sessionId.length > 128) return json({ error: 'bad_session' }, 400);
  const db = env.USAGE_DB;
  const envName = tellerEnv(env);
  const scope = await tellerScope(sessionId);
  try { await ensureSchema(db); } catch { return json({ error: 'db' }, 503); }

  try {
    const { action } = body || {};
    if (action === 'config') {
      // Teller's free tier counts every bank login ever made; at the cap, Connect is hidden.
      const limit = await limitStatus(env, db, 'teller', await countAllEnrollments(db, envName));
      return json({ applicationId: env.TELLER_APP_ID, environment: envName, ...limit });
    }

    if (action === 'save') {
      if (typeof body.accessToken !== 'string' || body.accessToken.length < 8 || body.accessToken.length > 300) return json({ error: 'bad_token' }, 400);
      if (!isTellerId(body.enrollmentId)) return json({ error: 'bad_enrollment' }, 400);
      const institution = typeof body.institution === 'string' ? body.institution.slice(0, 80) : null;
      // Check the token works before keeping it (and that it's really a Teller token).
      await tellerGet(env, body.accessToken, '/accounts');
      const existing = await findByEnrollment(db, scope, body.enrollmentId);
      if (!existing && (await countEnrollments(db, scope)) >= MAX_ENROLLMENTS_PER_SCOPE) return json({ error: 'link_limit' }, 403);
      // A new bank login was just made at Teller: it counts toward the free tier's cap for good.
      if (!existing) await countNew(db, 'teller', await countAllEnrollments(db, envName));
      const linkId = existing?.link_id || [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
      await saveEnrollment(db, { linkId, scope, env: envName, enrollmentId: body.enrollmentId, token: await seal(env, scope, body.accessToken), institution });
      return json({ linkId, institution, enrollmentId: body.enrollmentId });
    }

    if (action === 'sync') {
      if (!isLinkId(body.linkId)) return json({ error: 'bad_link' }, 400);
      const row = await getEnrollment(db, scope, body.linkId, envName);
      if (!row) return json({ error: 'unknown_item' }, 404);
      const token = await unseal(env, scope, row.token);
      const now = Date.now();
      const { now: _n, ...result } = await syncEnrollment(env, token, { lastGood: row.last_good, now });
      await markGood(db, row.link_id, now);
      return json({ ...result, enrollmentId: row.enrollment_id });
    }

    if (action === 'remove') {
      if (!isLinkId(body.linkId)) return json({ error: 'bad_link' }, 400);
      await deleteEnrollment(db, scope, body.linkId);
      return json({ ok: true });
    }

    return json({ error: 'bad_action' }, 400);
  } catch (err) {
    if (needsRelink(err)) return json({ error: 'relink', code: err.code, message: err.message }, 409);
    if (err instanceof TellerError) {
      if (err.status === 429) return json({ error: 'busy' }, 429);
      if (err.code === 'not_configured') return json({ error: 'not_configured' }, 503);
      return json({ error: 'teller', code: err.code }, 502);
    }
    return json({ error: 'server' }, 500);
  }
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}

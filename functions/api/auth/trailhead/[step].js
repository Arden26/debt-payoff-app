/**
 * Sign in with Trailhead (server/trailhead.js, docs/TRAILHEAD.md).
 *
 * GET  start?invite=…   off to Trailhead, from the sign-in screen (keeps an invite link's token)
 * GET  callback         back from Trailhead: signs in, connects, or sends the person to the next
 *                       screen. Always ends in the app, at /?trailhead=<what happened>
 * GET  person           → who came back from Trailhead without an account here: { email, name, existingOnly }
 * GET  status           (signed in) → { linked, email, merge }: for Settings
 * POST connect    { password }          (signed in) → { url }: connect this account
 * POST disconnect { password }          (signed in)
 * POST merge_open { proof }             (signed in) the other account's password or recovery code
 * POST merge_preview { keepId?, choices? } → what combining the two accounts would do
 * POST merge      { keepId, choices, seen } → { account }: do it, and stay signed in
 * POST merge_undo { id }                (signed in)
 *
 * Signing in with a password, or creating an account, right after `callback` connects it too:
 * login and signup in ../[action].js take `trailhead: true`.
 */
import {
  DEVICE_COOKIE, accountFromRequest, checkCurrentPassword, createSession, deviceCookie, ensureAuthSchema,
  hashToken, isLockedOut, readCookie, recordFailure, rememberDevice, sessionCookie,
} from '../../../../server/auth.js';
import {
  addLink, beginFlow, clearStep, finishFlow, linkFor, readStep, removeLink, startStep, takeStep, trailheadOn, updateStep,
} from '../../../../server/trailhead.js';
import { commitMerge, lastMerge, previewMerge, purgeOldMerges, undoMerge } from '../../../../server/accountMerge.js';
import { ensureRecoverySchema, normalizeCode } from '../../../../server/recovery.js';
import { hasPassword, isRequested } from '../../../../server/signupAccess.js';
import { recordAuthEvent } from '../../../../server/usage.js';

const withCookies = (headers, cookies) => {
  for (const c of cookies) if (c) headers.append('Set-Cookie', c);
  return headers;
};
const json = (body, status = 200, cookies = []) => new Response(JSON.stringify(body), {
  status, headers: withCookies(new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }), cookies),
});
const goTo = (url, cookies = []) => new Response(null, {
  status: 303, headers: withCookies(new Headers({ Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }), cookies),
});
const back = (what, cookies = [], page = 'dashboard') => goTo(`/?trailhead=${what}#/${page}`, [clearStep('flow'), ...cookies]);

async function sessionFor(db, request, userId) {
  return [
    sessionCookie(await createSession(db, userId)),
    deviceCookie(await rememberDevice(db, userId, readCookie(request, DEVICE_COOKIE))),
  ];
}

async function callback({ request, env, db }) {
  const params = new URL(request.url).searchParams;
  const flow = await takeStep(db, request, 'flow');
  const page = flow?.purpose === 'connect' ? 'settings' : 'dashboard';
  // Not a trip this browser started, or an old one: ignore whatever came with it.
  if (!flow || params.get('state') !== flow.state) return back('expired', [], page);
  if (params.get('error')) return back(params.get('error') === 'access_denied' ? 'denied' : 'error', [], page);

  let person;
  try {
    person = await finishFlow(env, request, flow, params.get('code') || '');
  } catch (err) {
    console.warn('trailhead sign-in failed:', err?.message);
    return back('error', [], page);
  }
  if (person.access === 'blocked') return back('blocked', [], page);
  const link = await linkFor(db, { sub: person.sub });

  if (flow.purpose === 'connect') {
    const account = await accountFromRequest(db, request);
    if (!account || account.userId !== flow.userId) return back('expired', [], page);
    if (link?.user_id === account.userId) return back('connected', [], page);
    if (link) {
      // Both have an account here: the person picks which one stays.
      return back('merge', [await startStep(db, 'merge', { mine: account.userId, other: link.user_id, proven: false })], page);
    }
    return back(await addLink(db, account.userId, person) ? 'connected' : 'other', [], page);
  }

  if (link) {
    await recordAuthEvent(db, link.user_id, 'login');
    return back('in', await sessionFor(db, request, link.user_id));
  }
  if (await isRequested(db, person.sub)) return back('waiting');
  return back('new', [await startStep(db, 'new', {
    sub: person.sub, email: person.email, name: person.name, invite: flow.invite || null,
    existingOnly: person.access === 'invite_required' || person.access === 'ask',
  })]);
}

/** The other account's own proof. Trailhead's sign-in alone could be someone holding an unlocked phone. */
async function provesOther(db, userId, proof, ip) {
  if (typeof proof !== 'string' || !proof.trim()) return 'wrong_proof';
  const bad = await checkCurrentPassword(db, userId, proof, ip);
  if (bad !== 'wrong_password') return bad;
  await ensureRecoverySchema(db);
  const row = await db.prepare('SELECT 1 AS ok FROM recovery_codes WHERE user_id = ?1 AND code_hash = ?2').bind(userId, await hashToken(normalizeCode(proof))).first();
  return row ? null : 'wrong_proof';
}

export async function onRequest({ request, env, params }) {
  const db = env.USAGE_DB;
  if (!db) return json({ error: 'not_configured' }, 503);
  if (!trailheadOn(env, request)) return json({ error: 'not_found' }, 404);
  const step = params.step;
  const url = new URL(request.url);
  await ensureAuthSchema(db);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  if (request.method === 'GET') {
    if (step === 'start') {
      const invite = url.searchParams.get('invite') || '';
      const { url: to, cookie } = await beginFlow(db, request, { purpose: 'signin', ...(/^[0-9a-f]{64}$/.test(invite) ? { invite } : {}) });
      return goTo(to, [cookie]);
    }
    if (step === 'callback') return callback({ request, env, db });
    if (step === 'person') {
      const p = await readStep(db, request, 'new');
      return p ? json({ email: p.email, name: p.name, existingOnly: p.existingOnly, invite: p.invite }) : json({ error: 'trailhead_expired' }, 404);
    }
    if (step === 'status') {
      const account = await accountFromRequest(db, request);
      if (!account) return json({ error: 'auth' }, 401);
      try { await purgeOldMerges(env, account.userId); } catch { /* next time */ }
      const link = await linkFor(db, { userId: account.userId });
      return json({ linked: Boolean(link), email: link?.email ?? null, merge: await lastMerge(db, account.userId) });
    }
    return json({ error: 'not_found' }, 404);
  }
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const account = await accountFromRequest(db, request);
  if (!account) return json({ error: 'auth' }, 401);
  let body;
  try {
    const text = await request.text();
    body = text.length > 200000 ? null : JSON.parse(text);
  } catch { body = null; }
  if (!body || typeof body !== 'object') return json({ error: 'bad_json' }, 400);

  if (step === 'connect' || step === 'disconnect') {
    if (step === 'disconnect' && !(await hasPassword(db, account.userId))) return json({ error: 'set_password_first' }, 409);
    const bad = await checkCurrentPassword(db, account.userId, body.password, ip);
    if (bad) return json({ error: bad }, bad === 'locked' ? 429 : 403);
    if (step === 'disconnect') { await removeLink(db, account.userId); return json({ ok: true }); }
    if (await linkFor(db, { userId: account.userId })) return json({ error: 'already_connected' }, 409);
    const { url: to, cookie } = await beginFlow(db, request, { purpose: 'connect', userId: account.userId });
    return json({ url: to }, 200, [cookie]);
  }

  if (step === 'merge_undo') {
    try {
      const out = await undoMerge(env, account.userId, String(body.id || ''));
      return json(out, out.error ? 409 : 200);
    } catch { return json({ error: 'db' }, 503); }
  }

  if (step === 'merge_open' || step === 'merge_preview' || step === 'merge') {
    const m = await readStep(db, request, 'merge');
    if (!m || m.mine !== account.userId) return json({ error: 'merge_gone' }, 404);
    if (step === 'merge_open') {
      const keys = [`merge:${m.other}`];
      if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
      const bad = await provesOther(db, m.other, body.proof, ip);
      if (bad) { await recordFailure(db, keys); return json({ error: bad }, bad === 'locked' ? 429 : 403); }
      await updateStep(db, request, 'merge', { ...m, proven: true });
      return json({ ok: true });
    }
    if (!m.proven) return json({ error: 'wrong_proof' }, 403);
    const ids = [m.mine, m.other];
    const choices = body.choices && typeof body.choices === 'object' ? body.choices : {};
    try {
      if (step === 'merge_preview') {
        const out = await previewMerge(env, ids, { keepId: body.keepId, choices });
        return json(out, out.error ? 409 : 200);
      }
      const out = await commitMerge(env, ids, { keepId: body.keepId, choices, seen: body.seen });
      if (out.error) return json({ error: out.error }, 409);
      await takeStep(db, request, 'merge');
      return json({ ok: true }, 200, [clearStep('merge'), ...(out.kept.id === m.mine ? [] : await sessionFor(db, request, out.kept.id))]);
    } catch (err) {
      console.warn('combining accounts failed:', err?.message);
      return json({ error: 'merge_failed' }, 503);
    }
  }
  return json({ error: 'not_found' }, 404);
}

/**
 * Sign in with Trailhead (server/trailhead.js, docs/TRAILHEAD.md).
 *
 * GET  start?invite=…   off to Trailhead, from the sign-in screen (keeps an invite link's token)
 * GET  start?for=reset  the same for a forgotten password: Trailhead asks for its password again
 * GET  callback         back from Trailhead: signs in, connects, or sends the person to the next
 *                       screen. Always ends in the app, at /?trailhead=<what happened>
 * GET  person           → who came back from Trailhead without an account here: { email, name, existingOnly }
 * GET  status           (signed in) → { linked, email, merge }: for Settings
 * POST connect    { password }          (signed in) → { url }: connect this account
 * POST disconnect { password }          (signed in)
 * POST merge_open { proof }             (signed in) the other account's password or recovery code
 * POST merge_other { proof, login, password } (signed in) another account of theirs, no Trailhead needed
 * POST merge_preview { keepId?, choices? } → what combining the two accounts would do
 * POST merge      { keepId, choices, seen } → { account }: do it, and stay signed in
 * POST merge_undo { id }                (signed in)
 *
 * Signing in with a password, or creating an account, right after `callback` connects it too:
 * login, signup and (after `start?for=reset`) reset in ../[action].js take `trailhead: true`.
 */
import {
  DEVICE_COOKIE, accountFromRequest, checkCurrentPassword, checkLogin, createSession, deviceCookie, ensureAuthSchema,
  hashToken, isKnownDevice, isLockedOut, isOwner, readCookie, recordFailure, rememberDevice, sessionCookie,
} from '../../../../server/auth.js';
import {
  addLink, beginFlow, clearStep, finishFlow, freshSignIn, linkFor, readStep, removeLink, startStep, takeStep, trailheadOn, updateStep,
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

/**
 * Back from Trailhead for a forgotten password. The connected account, and only it, may choose a
 * new one. Every "no" about the account sounds the same, so nobody learns which it was.
 */
async function resetCallback({ env, db, flow, person, ip }) {
  const keys = [`ip:${ip}`, `trailhead_reset:${person.sub}`];
  if (await isLockedOut(db, keys)) return back('locked');
  const link = await linkFor(db, { sub: person.sub });
  const user = link && await db.prepare('SELECT id, email, role FROM users WHERE id = ?1').bind(link.user_id).first();
  const fresh = freshSignIn(flow, person.authTime);
  // The owner's account can reset everyone else's, so Trailhead alone must never be enough for it.
  if (!fresh || !user || isOwner(env, user)) {
    await recordFailure(db, keys);
    return back(fresh ? 'noreset' : 'stale');
  }
  return back('reset', [await startStep(db, 'reset', { userId: user.id, sub: person.sub })]);
}

async function callback({ request, env, db, ip }) {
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
  if (flow.purpose === 'reset') return resetCallback({ env, db, flow, person, ip });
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
    // The owner's account runs the app, so a Trailhead password alone isn't enough: only a browser
    // that has signed in to it before gets the one tap. A new one needs the password first.
    const user = await db.prepare('SELECT id, email, role FROM users WHERE id = ?1').bind(link.user_id).first();
    if (isOwner(env, user) && !(await isKnownDevice(db, user.id, readCookie(request, DEVICE_COOKIE)))) return back('device');
    await recordAuthEvent(db, link.user_id, 'login');
    return back('in', await sessionFor(db, request, link.user_id));
  }
  if (await isRequested(db, person.sub)) return back('waiting');
  return back('new', [await startStep(db, 'new', {
    sub: person.sub, email: person.email, name: person.name, invite: flow.invite || null,
    existingOnly: person.access === 'invite_required' || person.access === 'ask',
  })]);
}

/** An account's own proof: its password or recovery code. Trailhead's sign-in alone could be someone holding an unlocked phone. */
async function proves(db, userId, proof, ip) {
  if (typeof proof !== 'string' || !proof.trim()) return 'wrong_proof';
  // The code first: a right one must not count as a wrong password.
  if (await isLockedOut(db, [`user:${userId}`, `ip:${ip}`])) return 'locked';
  await ensureRecoverySchema(db);
  const row = await db.prepare('SELECT 1 AS ok FROM recovery_codes WHERE user_id = ?1 AND code_hash = ?2').bind(userId, await hashToken(normalizeCode(proof))).first();
  if (row) return null;
  const bad = await checkCurrentPassword(db, userId, proof, ip);
  return bad === 'wrong_password' ? 'wrong_proof' : bad;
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
      if (url.searchParams.get('for') === 'reset') {
        const { url: to, cookie } = await beginFlow(db, request, { purpose: 'reset' });
        return goTo(to, [cookie]);
      }
      const invite = url.searchParams.get('invite') || '';
      const { url: to, cookie } = await beginFlow(db, request, { purpose: 'signin', ...(/^[0-9a-f]{64}$/.test(invite) ? { invite } : {}) });
      return goTo(to, [cookie]);
    }
    if (step === 'callback') return callback({ request, env, db, ip });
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

  // "I have another account": both accounts prove themselves, then it's the same as after Trailhead.
  if (step === 'merge_other') {
    const bad = await proves(db, account.userId, body.proof, ip);
    if (bad) return json({ error: bad === 'locked' ? bad : 'wrong_password' }, bad === 'locked' ? 429 : 403);
    const { user, error } = await checkLogin(db, body.login, body.password, ip, readCookie(request, DEVICE_COOKIE));
    if (error) return json({ error }, error === 'locked' ? 429 : 403);
    if (user.id === account.userId) return json({ error: 'same_account' }, 409);
    if (await linkFor(db, { userId: account.userId }) && await linkFor(db, { userId: user.id })) return json({ error: 'merge_links' }, 409);
    return json({ ok: true }, 200, [await startStep(db, 'merge', { mine: account.userId, other: user.id, proven: true })]);
  }

  if (step === 'merge_open' || step === 'merge_preview' || step === 'merge') {
    const m = await readStep(db, request, 'merge');
    if (!m || m.mine !== account.userId) return json({ error: 'merge_gone' }, 404);
    if (step === 'merge_open') {
      const keys = [`merge:${m.other}`];
      if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
      const bad = await proves(db, m.other, body.proof, ip);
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

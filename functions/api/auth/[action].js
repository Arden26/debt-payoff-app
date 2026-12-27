/**
 * /api/auth/me      GET  → { account } or 401 { signup } (who can join: 'invite' | 'approval' | 'open')
 * /api/auth/login   POST { login, password }             (login = email or username)
 * /api/auth/signup  POST { email, username, password, invite? }   (admin email, invited emails,
 *                        anyone holding a one-time invite link: server/inviteLinks.js, or as the
 *                        owner's sign-up setting allows: server/signupAccess.js; 'approval'
 *                        answers { requested: true } and creates no account yet)
 *                        → { account, recovery }: the recovery code, shown this once
 * login and signup with { trailhead: true } (no password for signup) also connect the Trailhead
 *                        person who just came back: ./trailhead/[step].js
 * /api/auth/invite  POST { token }                   → { ok } while an invite link still works
 *                    (checking doesn't use it up)
 * /api/auth/recover POST { login, code, password }  → { account, recovery }: forgot password with
 *                    the recovery code: new password, new code, signed out everywhere else
 * /api/auth/recovery_new POST { password }            (signed in) → { recovery }: replaces the code
 * /api/auth/username POST { username }                 (signed in: choose or change it)
 * /api/auth/logout  POST
 * /api/auth/password       POST { current, password }  (signed in: change it; other devices are signed out)
 * /api/auth/signout_others POST                       (signed in: end every other session)
 * /api/auth/delete         POST { password }          (signed in: delete the account and all its data)
 * /api/auth/forgot   POST { login }                  → { ok, email }: emails a reset link if the account
 *                    exists (never says whether it does); email = false when sending isn't set up
 * /api/auth/reset    POST { token, password }        → { account }: new password, signed out
 *                    everywhere else, signed in here (server/passwordReset.js)
 *                    POST { trailhead: true, password } → { account, recovery }: the same, right after
 *                    signing in to Trailhead again (./trailhead/[step].js)
 */
import {
  ensureAuthSchema, accountFromRequest, normalizeEmail, validEmail, validPassword,
  normalizeUsername, validUsername,
  hashPassword, checkLogin, isLockedOut, recordFailure, createSession, endSession,
  sessionCookie, clearCookie, canSignUp, publicAccount,
  endOtherSessions, checkCurrentPassword, setPassword,
  DEVICE_COOKIE, deviceCookie, readCookie, rememberDevice, isKnownDevice, guessKeys, parseLogin,
  MAX_FAILED_ALL_ADDRESSES,
} from '../../../server/auth.js';
import { newRecoveryCode, redeemRecoveryCode, hasRecoveryCode, ensureRecoverySchema } from '../../../server/recovery.js';
import { deleteAccount } from '../../../server/account.js';
import { recordAuthEvent, isOwner } from '../../../server/usage.js';
import { accessOf } from '../../../server/access.js';
import { serverOn } from '../../../server/aiRoute.js';
import {
  EMAIL_LINK_MINUTES, allowForgot, findAccount, createResetToken, resetUrl, resetEmail, sendEmail,
  emailConfigured, redeemResetToken, resetAccount, validResetToken,
} from '../../../server/passwordReset.js';
import {
  OPEN_SIGNUPS_PER_DAY, REQUESTS_PER_IP, addRequest, createAccount, getSignupMode, hasPassword, isWaiting, listRequests, reservedEmail, trailheadPw,
} from '../../../server/signupAccess.js';
import { addLink, clearStep, endSteps, ensureTrailheadSchema, linkFor, noticeOn, readStep, reportStatus, takeStep, trailheadOn, trailheadReady } from '../../../server/trailhead.js';
import { mergedInto, purgeOldMerges } from '../../../server/accountMerge.js';
import { notifyOwner } from '../../../server/push.js';
import { checkInviteLink, redeemInviteLink, restoreInviteLink } from '../../../server/inviteLinks.js';

/**
 * The account the browser sees, plus what it may use (server/access.js; checked again on every
 * request): `ai` (the assistant), `cloud`, `plaid`, `aiChoices` (which AI it may pick),
 * `aiServer` (the owner's AI server is in use, so "Faster answers" can be offered: 'own' for the
 * owner, 'owner' for everyone else) and
 * `recovery` (has a recovery code). With Trailhead sign-in on (server/trailhead.js) also
 * `trailhead`: { linked, notice }, or { linked, elsewhere } at an address it doesn't work at, and `password: false` for an account that has none.
 */
const withAi = async (db, env, a, trailhead = false) => {
  const extra = {};
  if (trailheadReady(env)) {
    const { id } = await db.prepare('SELECT id FROM users WHERE email = ?1').bind(a.email).first();
    const linked = Boolean(await linkFor(db, { userId: id }));
    extra.trailhead = trailhead ? { linked, notice: await noticeOn(db) } : { linked, elsewhere: true };
    if (!(await hasPassword(db, id))) extra.password = false;
  }
  const may = await accessOf(db, env, a);
  const ai = may.assistant;
  const server = ai && (await serverOn(env, db));
  return {
    ...publicAccount(a, env),
    ai,
    cloud: may.cloud,
    plaid: may.plaid,
    // Apple's model runs on the person's own phone and costs nothing.
    aiChoices: { server: ai, cloud: may.cloud, apple: true },
    ...(server ? { aiServer: isOwner(env, a) ? 'own' : 'owner' } : {}),
    recovery: await hasRecoveryCode(db, a.email),
    ...extra,
  };
};

const json = (body, status = 200, cookie) => {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of [cookie].flat()) if (c) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
};

async function readBody(request) {
  const text = await request.text();
  if (text.length > 4096) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export async function onRequest({ request, env, params, waitUntil }) {
  const db = env.USAGE_DB;
  if (!db) return json({ error: 'not_configured' }, 503);
  try { await ensureAuthSchema(db); await ensureRecoverySchema(db); } catch { return json({ error: 'db' }, 503); }
  const action = params.action;
  const device = readCookie(request, DEVICE_COOKIE);
  const trailhead = trailheadOn(env, request);

  /** Signs this browser in to the account: the session cookie plus the device one. */
  const signIn = async (user, extra = {}, cookies = []) => {
    const token = await createSession(db, user.id);
    const known = await rememberDevice(db, user.id, device);
    const account = await withAi(db, env, { email: user.email, username: user.username, role: user.role, sessionId: user.session_id }, trailhead);
    return json({ account, ...extra }, 200, [sessionCookie(token), deviceCookie(known), ...cookies]);
  };

  if (action === 'me') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth', signup: await getSignupMode(db), ...(trailheadReady(env) ? { trailhead: trailhead || 'elsewhere' } : {}) }, 401);
    if (isOwner(env, account)) {
      const report = reportStatus(env, db);
      if (waitUntil) waitUntil(report); else await report;
    }
    const requests = isOwner(env, account) ? (await listRequests(db)).length : 0;
    return json({ account: { ...(await withAi(db, env, account, trailhead)), ...(requests ? { requests } : {}) } });
  }

  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  // Choose or change the username of the signed-in account.
  if (action === 'username') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    const body = await readBody(request);
    const username = normalizeUsername(body?.username);
    if (!validUsername(username)) return json({ error: 'bad_username' }, 400);
    if (username !== account.username) {
      const taken = await db.prepare('SELECT 1 AS x FROM users WHERE username = ?1').bind(username).first();
      if (taken) return json({ error: 'username_taken' }, 409);
      try {
        await db.prepare('UPDATE users SET username = ?2 WHERE id = ?1').bind(account.userId, username).run();
      } catch {
        return json({ error: 'username_taken' }, 409);
      }
    }
    return json({ account: await withAi(db, env, { ...account, username }, trailhead) });
  }

  // Change password (needs the current one); every other device is signed out.
  if (action === 'password') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    const body = await readBody(request);
    if (!validPassword(body?.password)) return json({ error: 'weak_password' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const bad = await checkCurrentPassword(db, account.userId, body?.current, ip);
    if (bad) return json({ error: bad }, bad === 'locked' ? 429 : 403);
    await setPassword(db, account.userId, body.password);
    await endSteps(db, account.userId);
    const ended = await endOtherSessions(db, request, account.userId);
    return json({ ok: true, ended });
  }

  if (action === 'recovery_new') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    const body = await readBody(request);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    // Joined with Trailhead by request: no password to ask for, and no code yet. Their first one.
    const first = !(await hasPassword(db, account.userId)) && !(await hasRecoveryCode(db, account.email));
    const bad = first ? null : await checkCurrentPassword(db, account.userId, body?.password, ip);
    if (bad) return json({ error: bad }, bad === 'locked' ? 429 : 403);
    return json({ ok: true, recovery: await newRecoveryCode(db, account.userId) });
  }

  if (action === 'signout_others') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    return json({ ok: true, ended: await endOtherSessions(db, request, account.userId) });
  }

  // Delete the account and everything stored for it (needs the password).
  if (action === 'delete') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    const body = await readBody(request);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const bad = await checkCurrentPassword(db, account.userId, body?.password, ip);
    if (bad) return json({ error: bad }, bad === 'locked' ? 429 : 403);
    let err;
    try {
      // Accounts combined into this one go too (never for the owner, whose account stays).
      if (!isOwner(env, account)) await purgeOldMerges(env, account.userId, Date.now(), { all: true });
      err = await deleteAccount(env, account);
    } catch { return json({ error: 'delete_failed' }, 503); }
    if (err === 'owner') return json({ error: 'owner_cannot_delete' }, 403);
    return json({ ok: true }, 200, clearCookie());
  }

  if (action === 'logout') {
    await endSession(db, request);
    return json({ ok: true }, 200, clearCookie());
  }

  // Forgot password: same answer whether or not the account exists.
  if (action === 'forgot') {
    const body = await readBody(request);
    const login = typeof body?.login === 'string' ? body.login.slice(0, 254) : '';
    if (!login.trim()) return json({ error: 'bad_email' }, 400);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const email = emailConfigured(env);
    if (!(await allowForgot(db, login, ip))) return json({ error: 'locked' }, 429);
    const user = email ? await findAccount(db, login) : null;
    if (user) {
      const token = await createResetToken(db, user.id, EMAIL_LINK_MINUTES * 60000);
      await sendEmail(env, { to: user.email, ...resetEmail(resetUrl(new URL(request.url).origin, token)) });
    }
    return json({ ok: true, email });
  }

  // Is this invite link still good? Asked when the link is opened; only signing up uses it.
  if (action === 'invite') {
    const body = await readBody(request);
    const keys = [`ip:${request.headers.get('CF-Connecting-IP') || 'local'}`];
    if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
    if (await checkInviteLink(db, body?.token)) return json({ ok: true });
    await recordFailure(db, keys);
    return json({ error: 'bad_invite' }, 400);
  }

  const body = await readBody(request);
  // Just back from Trailhead with no account joined to it: signing in or signing up joins it.
  const person = trailhead && body?.trailhead === true && (action === 'login' || action === 'signup') ? await readStep(db, request, 'new') : null;
  if (body?.trailhead === true && !person && action !== 'reset') return json({ error: 'trailhead_expired' }, 400);
  const password = person && action === 'signup' ? '' : body?.password;
  if (typeof password !== 'string' || password.length > 200) return json({ error: 'bad_password' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  // Set a new password from a reset link.
  if (action === 'reset') {
    const keys = [`ip:${ip}`];
    if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
    if (body?.trailhead === true) {
      if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
      const step = trailhead ? await takeStep(db, request, 'reset') : null;
      // Looked up again: it may have been disconnected, or made the owner's, since.
      const link = step ? await linkFor(db, { sub: step.sub }) : null;
      const user = link && link.user_id === step.userId
        ? await db.prepare('SELECT id, email, username, role, session_id FROM users WHERE id = ?1').bind(step.userId).first() : null;
      if (!user || isOwner(env, user)) { await recordFailure(db, keys); return json({ error: 'trailhead_expired' }, 400); }
      await resetAccount(db, user.id, password);
      await endSteps(db, user.id);
      await recordAuthEvent(db, user.id, 'login');
      return signIn(user, { recovery: await newRecoveryCode(db, user.id) }, [clearStep('reset')]);
    }
    if (!validResetToken(body?.token)) { await recordFailure(db, keys); return json({ error: 'bad_link' }, 400); }
    if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
    const user = await redeemResetToken(db, body.token, password);
    if (!user) { await recordFailure(db, keys); return json({ error: 'bad_link' }, 400); }
    await db.prepare('DELETE FROM known_devices WHERE user_id = ?1').bind(user.id).run();
    await endSteps(db, user.id);
    await recordAuthEvent(db, user.id, 'login');
    return signIn(user);
  }

  // Forgot password, with the recovery code.
  if (action === 'recover') {
    const who = parseLogin(body?.login);
    if (!who) return json({ error: 'bad_code' }, 400);
    if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
    const { near, wide, keys } = guessKeys(`recover:${who.field}:${who.value}`, ip);
    if (await isLockedOut(db, near)) return json({ error: 'locked' }, 429);
    const found = await findAccount(db, body.login);
    if (await isLockedOut(db, [wide], Date.now(), MAX_FAILED_ALL_ADDRESSES)
      && !(found && await isKnownDevice(db, found.id, device))) return json({ error: 'locked' }, 429);
    const user = found ? await redeemRecoveryCode(db, found.id, body.code, password) : null;
    if (!user) { await recordFailure(db, keys); return json({ error: 'bad_code' }, 400); }
    await endSteps(db, user.id);
    await recordAuthEvent(db, user.id, 'login');
    return signIn(user, { recovery: await newRecoveryCode(db, user.id) });
  }

  if (action === 'login') {
    // One box for "email or username".
    const { user, error } = await checkLogin(db, body?.login ?? body?.email, password, ip, device);
    if (error === 'locked') return json({ error: 'locked' }, 429);
    if (error) {
      if (await isWaiting(db, body?.login ?? body?.email, password)) return json({ error: 'pending' }, 403);
      const into = await mergedInto(db, body?.login ?? body?.email, password);
      if (into) return json({ error: 'merged', into }, 403);
      return json({ error: 'wrong' }, 401);
    }
    if (person && !(await addLink(db, user.id, person))) return json({ error: 'trailhead_other' }, 409);
    await recordAuthEvent(db, user.id, 'login');
    return signIn(user, {}, person ? [clearStep('new')] : []);
  }

  if (action === 'signup') {
    if (person?.existingOnly) return json({ error: 'trailhead_existing_only' }, 403);
    if (person && await linkFor(db, { sub: person.sub })) return json({ error: 'trailhead_expired' }, 409);
    if (person) await ensureTrailheadSchema(db);
    const makePw = () => (person ? trailheadPw(person.sub) : hashPassword(password));
    const email = normalizeEmail(body?.email);
    const username = normalizeUsername(body?.username);
    if (!validEmail(email)) return json({ error: 'bad_email' }, 400);
    const keys = [`email:${email}`, `ip:${ip}`];
    if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
    if (!validUsername(username)) return json({ error: 'bad_username' }, 400);
    if (!person && !validPassword(password)) return json({ error: 'weak_password' }, 400);
    // Invite check first, so people who can't join can't probe which usernames exist.
    const linked = body?.invite ? await checkInviteLink(db, body.invite) : false;
    const invited = linked || await canSignUp(db, env, email);
    // Without an invite, it depends on the owner's choice (server/signupAccess.js).
    const mode = invited ? 'invite' : await getSignupMode(db);
    const refuse = async () => {
      await recordFailure(db, keys);
      return json({ error: body?.invite ? 'bad_invite' : 'not_invited' }, 403);
    };
    if (!invited && mode === 'invite') return refuse();
    const hasAccount = Boolean(await db.prepare('SELECT 1 AS x FROM users WHERE email = ?1').bind(email).first());
    const usernameTaken = async () => Boolean(await db.prepare('SELECT 1 AS x FROM users WHERE username = ?1').bind(username).first());

    if (mode === 'approval') {
      const requestKey = [`request:${ip}`];
      if (await isLockedOut(db, requestKey, Date.now(), REQUESTS_PER_IP)) return json({ error: 'locked' }, 429);
      await recordFailure(db, requestKey);
      if (await usernameTaken()) return json({ error: 'username_taken' }, 409);
      // The same answer whether or not the email has an account, so strangers can't find out.
      const pw = await makePw();
      if (hasAccount) return json({ requested: true });
      const out = await addRequest(db, { email, username, pw });
      if (out.error) return json({ error: out.error }, out.error === 'username_taken' ? 409 : 429);
      if (out.added && !out.quiet) {
        const ping = notifyOwner(env, {
          title: 'Someone wants to join', body: 'Open the admin panel to approve or decline.', tag: 'join-request', url: '/#/admin',
        }).catch(() => {});
        if (waitUntil) waitUntil(ping); else await ping;
      }
      return json({ requested: true });
    }

    if (mode === 'open') {
      if (await reservedEmail(db, env, email)) return refuse();
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE created_at > ?1').bind(Date.now() - 86400000).first();
      if (n >= OPEN_SIGNUPS_PER_DAY) return json({ error: 'signups_full' }, 429);
    }
    // A link lets the holder pick any email, but not one that unlocks something extra.
    if (linked && await reservedEmail(db, env, email) && !(await canSignUp(db, env, email))) return refuse();
    if (hasAccount) {
      // Counted for link and open sign-ups, so they can't be used to look up who has an account.
      if (linked || mode === 'open') await recordFailure(db, keys);
      return json({ error: 'exists' }, 409);
    }
    if (await usernameTaken()) return json({ error: 'username_taken' }, 409);

    const pw = await makePw();
    // Use the link up before creating the account: of two sign-ups at once, only one gets it.
    const used = linked ? await redeemInviteLink(db, body.invite) : null;
    if (linked && !used && !(await canSignUp(db, env, email))) return json({ error: 'bad_invite' }, 403);
    const user = await createAccount(db, env, { email, username, pw });
    if (!user) {
      // Lost a race for the same email or username.
      if (used) await restoreInviteLink(db, used);
      return json({ error: 'username_taken' }, 409);
    }
    await recordAuthEvent(db, user.id, 'signup');
    const recovery = await newRecoveryCode(db, user.id);
    return signIn(user, { recovery }, person ? [clearStep('new')] : []);
  }

  return json({ error: 'not_found' }, 404);
}

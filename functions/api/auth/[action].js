/**
 * /api/auth/me      GET  → { account } or 401
 * /api/auth/login   POST { login, password }             (login = email or username)
 * /api/auth/signup  POST { email, username, password }   (admin email or invited emails only)
 *                        → { account, recovery }: the recovery code, shown this once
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
 */
import {
  ensureAuthSchema, accountFromRequest, normalizeEmail, validEmail, validPassword,
  normalizeUsername, validUsername,
  hashPassword, checkLogin, isLockedOut, recordFailure, createSession, endSession,
  sessionCookie, clearCookie, canSignUp, isAdminEmail, newSpaceId, publicAccount,
  endOtherSessions, checkCurrentPassword, setPassword,
  DEVICE_COOKIE, deviceCookie, readCookie, rememberDevice, isKnownDevice, guessKeys, parseLogin,
  MAX_FAILED_ALL_ADDRESSES,
} from '../../../server/auth.js';
import { newRecoveryCode, redeemRecoveryCode, hasRecoveryCode, ensureRecoverySchema } from '../../../server/recovery.js';
import { deleteAccount } from '../../../server/account.js';
import { recordAuthEvent, aiAllowed, isOwner } from '../../../server/usage.js';
import { serverOn } from '../../../server/aiRoute.js';
import {
  EMAIL_LINK_MINUTES, allowForgot, findAccount, createResetToken, resetUrl, resetEmail, sendEmail,
  emailConfigured, redeemResetToken, validResetToken,
} from '../../../server/passwordReset.js';

/**
 * The account the browser sees, plus `ai` (may use the AI assistant; the server checks again),
 * `aiServer` (the owner's AI server is in use, so "Faster answers" can be offered: 'own' for the
 * owner, 'owner' for everyone else) and
 * `recovery` (has a recovery code).
 */
const withAi = async (db, env, a) => {
  const ai = await aiAllowed(db, env, a);
  const server = ai && (await serverOn(env, db));
  return {
    ...publicAccount(a, env),
    ai,
    ...(server ? { aiServer: isOwner(env, a) ? 'own' : 'owner' } : {}),
    recovery: await hasRecoveryCode(db, a.email),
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

export async function onRequest({ request, env, params }) {
  const db = env.USAGE_DB;
  if (!db) return json({ error: 'not_configured' }, 503);
  try { await ensureAuthSchema(db); await ensureRecoverySchema(db); } catch { return json({ error: 'db' }, 503); }
  const action = params.action;
  const device = readCookie(request, DEVICE_COOKIE);

  /** Signs this browser in to the account: the session cookie plus the device one. */
  const signIn = async (user, extra = {}) => {
    const token = await createSession(db, user.id);
    const known = await rememberDevice(db, user.id, device);
    const account = await withAi(db, env, { email: user.email, username: user.username, role: user.role, sessionId: user.session_id });
    return json({ account, ...extra }, 200, [sessionCookie(token), deviceCookie(known)]);
  };

  if (action === 'me') {
    const account = await accountFromRequest(db, request);
    return account ? json({ account: await withAi(db, env, account) }) : json({ error: 'auth' }, 401);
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
    return json({ account: await withAi(db, env, { ...account, username }) });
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
    const ended = await endOtherSessions(db, request, account.userId);
    return json({ ok: true, ended });
  }

  if (action === 'recovery_new') {
    const account = await accountFromRequest(db, request);
    if (!account) return json({ error: 'auth' }, 401);
    const body = await readBody(request);
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const bad = await checkCurrentPassword(db, account.userId, body?.password, ip);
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
    try { err = await deleteAccount(env, account); } catch { return json({ error: 'delete_failed' }, 503); }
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

  const body = await readBody(request);
  const password = body?.password;
  if (typeof password !== 'string' || password.length > 200) return json({ error: 'bad_password' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  // Set a new password from a reset link.
  if (action === 'reset') {
    const keys = [`ip:${ip}`];
    if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
    if (!validResetToken(body?.token)) { await recordFailure(db, keys); return json({ error: 'bad_link' }, 400); }
    if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
    const user = await redeemResetToken(db, body.token, password);
    if (!user) { await recordFailure(db, keys); return json({ error: 'bad_link' }, 400); }
    await db.prepare('DELETE FROM known_devices WHERE user_id = ?1').bind(user.id).run();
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
    await recordAuthEvent(db, user.id, 'login');
    return signIn(user, { recovery: await newRecoveryCode(db, user.id) });
  }

  if (action === 'login') {
    // One box for "email or username".
    const { user, error } = await checkLogin(db, body?.login ?? body?.email, password, ip, device);
    if (error === 'locked') return json({ error: 'locked' }, 429);
    if (error) return json({ error: 'wrong' }, 401);
    await recordAuthEvent(db, user.id, 'login');
    return signIn(user);
  }

  if (action === 'signup') {
    const email = normalizeEmail(body?.email);
    const username = normalizeUsername(body?.username);
    if (!validEmail(email)) return json({ error: 'bad_email' }, 400);
    const keys = [`email:${email}`, `ip:${ip}`];
    if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);
    if (!validUsername(username)) return json({ error: 'bad_username' }, 400);
    if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
    // Invite check first, so people who weren't invited can't probe which usernames exist.
    if (!(await canSignUp(db, env, email))) {
      await recordFailure(db, keys);
      return json({ error: 'not_invited' }, 403);
    }
    if (await db.prepare('SELECT 1 AS x FROM users WHERE email = ?1').bind(email).first()) return json({ error: 'exists' }, 409);
    if (await db.prepare('SELECT 1 AS x FROM users WHERE username = ?1').bind(username).first()) return json({ error: 'username_taken' }, 409);

    const admin = isAdminEmail(env, email);
    // The admin's account takes over their existing data (ADMIN_SYNC_CODE); others start fresh.
    const spaceId = admin && env.ADMIN_SYNC_CODE ? String(env.ADMIN_SYNC_CODE).trim().toLowerCase() : newSpaceId();
    const id = crypto.randomUUID();
    try {
      await db.prepare('INSERT INTO users (id, email, username, pw, role, session_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
        .bind(id, email, username, await hashPassword(password), admin ? 'admin' : 'user', spaceId, Date.now())
        .run();
    } catch {
      // Lost a race for the same email or username.
      return json({ error: 'username_taken' }, 409);
    }
    await db.prepare('DELETE FROM invites WHERE email = ?1').bind(email).run();
    await recordAuthEvent(db, id, 'signup');
    const recovery = await newRecoveryCode(db, id);
    return signIn({ id, email, username, role: admin ? 'admin' : 'user', session_id: spaceId }, { recovery });
  }

  return json({ error: 'not_found' }, 404);
}

/**
 * /api/auth/me      GET  → { account } or 401
 * /api/auth/login   POST { email, password }
 * /api/auth/signup  POST { email, password }   (admin email or invited emails only)
 * /api/auth/logout  POST
 */
import {
  ensureAuthSchema, accountFromRequest, normalizeEmail, validEmail, validPassword,
  hashPassword, verifyPassword, burnTime, isLockedOut, recordFailure, createSession, endSession,
  sessionCookie, clearCookie, canSignUp, isAdminEmail, newSpaceId, publicAccount,
} from '../../../server/auth.js';

const json = (body, status = 200, cookie) => {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (cookie) headers['Set-Cookie'] = cookie;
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
  try { await ensureAuthSchema(db); } catch { return json({ error: 'db' }, 503); }
  const action = params.action;

  if (action === 'me') {
    const account = await accountFromRequest(db, request);
    return account ? json({ account: publicAccount(account) }) : json({ error: 'auth' }, 401);
  }

  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  if (action === 'logout') {
    await endSession(db, request);
    return json({ ok: true }, 200, clearCookie());
  }

  const body = await readBody(request);
  const email = normalizeEmail(body?.email);
  const password = body?.password;
  if (!validEmail(email)) return json({ error: 'bad_email' }, 400);
  if (typeof password !== 'string' || password.length > 200) return json({ error: 'bad_password' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const keys = [`email:${email}`, `ip:${ip}`];

  if (await isLockedOut(db, keys)) return json({ error: 'locked' }, 429);

  if (action === 'login') {
    const user = await db.prepare('SELECT id, pw, email, role, session_id FROM users WHERE email = ?1').bind(email).first();
    const ok = user ? await verifyPassword(password, user.pw) : (await burnTime(password), false);
    if (!ok) {
      await recordFailure(db, keys);
      return json({ error: 'wrong' }, 401);
    }
    const token = await createSession(db, user.id);
    return json({ account: publicAccount({ email: user.email, role: user.role, sessionId: user.session_id }) }, 200, sessionCookie(token));
  }

  if (action === 'signup') {
    if (!validPassword(password)) return json({ error: 'weak_password' }, 400);
    if (!(await canSignUp(db, env, email))) {
      await recordFailure(db, keys); // stops using sign-up to probe for invited emails
      return json({ error: 'not_invited' }, 403);
    }
    const exists = await db.prepare('SELECT 1 AS x FROM users WHERE email = ?1').bind(email).first();
    if (exists) return json({ error: 'exists' }, 409);

    const admin = isAdminEmail(env, email);
    // The admin's account takes over their existing data (ADMIN_SYNC_CODE); others start fresh.
    const spaceId = admin && env.ADMIN_SYNC_CODE ? String(env.ADMIN_SYNC_CODE).trim().toLowerCase() : newSpaceId();
    const id = crypto.randomUUID();
    try {
      await db.prepare('INSERT INTO users (id, email, pw, role, session_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
        .bind(id, email, await hashPassword(password), admin ? 'admin' : 'user', spaceId, Date.now())
        .run();
    } catch {
      return json({ error: 'exists' }, 409);
    }
    await db.prepare('DELETE FROM invites WHERE email = ?1').bind(email).run();
    const token = await createSession(db, id);
    return json({ account: { email, role: admin ? 'admin' : 'user', sessionId: spaceId } }, 200, sessionCookie(token));
  }

  return json({ error: 'not_found' }, 404);
}

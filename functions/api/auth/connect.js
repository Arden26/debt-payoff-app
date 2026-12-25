/**
 * /api/auth/connect?q=…: the sign-in step of connecting an agent app. The connector's Allow page
 * (workers/mcp) sends the browser here when it doesn't know who's there. It's on the app's own
 * address so the phone offers the saved password. Signed in already: straight back to Allow.
 *
 * `q` is the Allow page's own query, handed back untouched. The only place this ever sends anyone
 * is the connector, with a one-time ticket (server/connector.js); nothing is allowed here.
 */
import {
  accountFromRequest, checkLogin, createSession, DEVICE_COOKIE, deviceCookie, ensureAuthSchema, isOwner,
  readCookie, rememberDevice, sessionCookie,
} from '../../../server/auth.js';
import { CONNECTOR_URL, createLink } from '../../../server/connector.js';
import { LOGIN_ERRORS, page, signInFields } from '../../../server/connectPage.js';
import { recordAuthEvent } from '../../../server/usage.js';

const OPTIONS = { formAction: `'self' ${CONNECTOR_URL}`, referrer: 'same-origin' };

const signInPage = (error, login) => page('Sign in to FinanceOS', `<h1>Sign in to FinanceOS</h1>
<p>Then you can connect your agent app. It never sees your password.</p>
${error ? `<p class="error" role="alert">${LOGIN_ERRORS[error]}</p>` : ''}
<form method="post">
  ${signInFields(login)}
  <div class="row"><button class="primary" data-busy="Signing in…">Continue</button></div>
</form>`, error === 'locked' ? 429 : error ? 401 : 200, undefined, OPTIONS);

async function goOn(env, db, account, q, cookies = []) {
  if (!isOwner(env, account)) {
    return page('Not available', '<h1>Not available for this account</h1><p>Connecting agent apps is turned off for this FinanceOS account.</p>', 403, undefined, OPTIONS);
  }
  const next = new URL('/start', CONNECTOR_URL);
  next.searchParams.set('to', 'authorize');
  next.searchParams.set('ticket', await createLink(db, account.userId, 'ticket'));
  next.searchParams.set('q', q);
  const headers = new Headers({ Location: next.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers });
}

export async function onRequest({ request, env }) {
  const db = env.USAGE_DB;
  if (!db) return new Response('Not available', { status: 503 });
  await ensureAuthSchema(db);
  const q = new URL(request.url).searchParams.get('q') || '';

  if (request.method === 'GET') {
    const account = await accountFromRequest(db, request);
    return account ? goOn(env, db, account, q) : signInPage();
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const form = await request.formData();
  const login = String(form.get('login') || '').slice(0, 254);
  const device = readCookie(request, DEVICE_COOKIE);
  const { user, error } = await checkLogin(db, login, String(form.get('password') || ''), request.headers.get('CF-Connecting-IP') || 'local', device);
  if (error) return signInPage(error, login);
  await recordAuthEvent(db, user.id, 'login');
  return goOn(env, db, { ...user, userId: user.id }, q, [
    sessionCookie(await createSession(db, user.id)), deviceCookie(await rememberDevice(db, user.id, device)),
  ]);
}

/**
 * The connector's own pages:
 *
 * - /start: where the app's Connect buttons (Settings → Agent apps) go. Swaps the ticket the
 *   signed-in app made for a short cookie here, then opens the agent app.
 * - /authorize: the agent app sends you here to connect. With that cookie, and only when access
 *   goes to an agent app we know, it's one Allow button. Otherwise you sign in with your
 *   FinanceOS email (or username) and password, checked by the app's own sign-in code
 *   (server/auth.js: same password hashes, same lockout). Only accounts in
 *   MCP_ALLOWED_USER_IDS can finish; everyone else is turned away before any grant exists.
 * - /connections: sign in to disconnect every agent app, which revokes all grants and tokens.
 *
 * Nothing here logs a password, a token or a request body.
 */
import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider';
import { checkLogin, ensureAuthSchema } from '../../../server/auth.js';
import { addApp, BROWSER_MS, createLink, peekLink, removeAllApps, spendLink } from '../../../server/connector.js';
import { consentPage, esc, LOGIN_ERRORS, page, signInFields } from '../../../server/connectPage.js';
import { isKnownHost, startUrl } from './apps.js';
import { isAllowed } from './store.js';

const ipOf = (request) => request.headers.get('CF-Connecting-IP') || 'local';

// ── One-tap sign-in ───────────────────────────────────────────────────────────

const LINK_COOKIE = '__Host-fos_agent';
const linkCookie = (value, seconds) => `${LINK_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
const readLinkCookie = (request) => (request.headers.get('Cookie') || '').split(/;\s*/)
  .find((c) => c.startsWith(`${LINK_COOKIE}=`))?.slice(LINK_COOKIE.length + 1) ?? null;

/** Marks an Allow page that already went through the app's sign-in, so it never goes there twice. */
const SIGNED_IN = 'fos_signed_in';
function withParam(query, name) {
  const q = new URLSearchParams(query || '');
  q.set(name, '1');
  return q;
}

/** GET /start?to=claude&ticket=…: remember who you are for a few minutes, then open the agent app. */
export async function start(request, env) {
  const params = new URL(request.url).searchParams;
  // Back from signing in on the app's own page: on to the Allow page it came from.
  const location = params.get('to') === 'authorize'
    ? `/authorize?${withParam(params.get('q'), SIGNED_IN)}`
    : startUrl(params.get('to'), env.MCP_RESOURCE);
  if (request.method !== 'GET' || !location) return new Response('Not found', { status: 404 });
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  // An old or used ticket still opens the app; the Allow page then asks for the password.
  const userId = await spendLink(env.USAGE_DB, params.get('ticket'), 'ticket');
  if (isAllowed(env, userId)) headers.append('Set-Cookie', linkCookie(await createLink(env.USAGE_DB, userId, 'browser'), BROWSER_MS / 1000));
  return new Response(null, { status: 303, headers });
}

/** The account the one-tap cookie is for: { id, email } when this app may use it, or null. */
async function linkedUser(request, env, details) {
  if (details.redirectIsLoopback || !isKnownHost(details.redirectHost)) return null;
  const userId = await peekLink(env.USAGE_DB, readLinkCookie(request), 'browser');
  if (!isAllowed(env, userId)) return null;
  return env.USAGE_DB.prepare('SELECT id, email FROM users WHERE id = ?1').bind(userId).first();
}

function authError(error) {
  if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const message = error instanceof AuthorizationError ? error.description : 'This app could not be verified.';
    return page('Can’t connect', `<h1>Can’t connect</h1><p>${esc(message || 'This sign-in link is not valid any more. Start connecting again.')}</p>`, 400);
  }
  throw error;
}

/** GET and POST /authorize. */
export async function authorize(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  const url = new URL(request.url);
  const action = `${url.pathname}${url.search}`;
  try {
    if (request.method === 'GET') {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const user = await linkedUser(request, env, details);
      // Not known here (Claude opened its own browser): sign in on the app's address, where the
      // phone has the password saved, or not at all if this browser is signed in there.
      if (!user && env.APP_URL && !details.redirectIsLoopback && isKnownHost(details.redirectHost) && !url.searchParams.has(SIGNED_IN)) {
        const signIn = new URL('/api/auth/connect', env.APP_URL);
        signIn.searchParams.set('q', url.search.slice(1));
        return new Response(null, { status: 302, headers: { Location: signIn.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      }
      const consent = await oauth.beginConsent(authRequest);
      return page('Connect to FinanceOS', consentPage(details, consent.handle, action, null, user), 200, consent.headers);
    }
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });

    const form = await request.formData();
    const handle = String(form.get('handle') || '');
    const decision = form.get('decision');
    if (decision !== 'approve' && decision !== 'allow') {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const db = env.USAGE_DB;
    await ensureAuthSchema(db);
    const details = await oauth.describeConsent(await oauth.parseAuthRequest(request));
    let user;
    let error;
    if (decision === 'allow') {
      // Works for one connection: used up here.
      user = await linkedUser(request, env, details);
      if (!user || await spendLink(db, readLinkCookie(request), 'browser') !== user.id) error = 'expired';
    } else {
      ({ user, error } = await checkLogin(db, String(form.get('login') || ''), String(form.get('password') || ''), ipOf(request)));
    }
    if (error) {
      // The same page again, with the same one-time handle (it hasn't been used yet).
      return page('Connect to FinanceOS', consentPage(details, handle, action, LOGIN_ERRORS[error], null, form.get('login')), error === 'locked' ? 429 : 401);
    }
    if (!isAllowed(env, user.id)) {
      // A real FinanceOS account that isn't on the connector's allowlist: no grant, no code.
      await oauth.denyConsent(request, handle).catch(() => {});
      return page('Not available', '<h1>Not available for this account</h1><p>Connecting agent apps is turned off for this FinanceOS account.</p>', 403);
    }

    const approved = await oauth.approveConsent(request, handle);
    if (decision === 'allow') approved.headers.append('Set-Cookie', linkCookie('', 0));
    const appId = await addApp(db, user.id, details.clientName);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { connectedAt: Date.now(), appId },
      scope: approved.request.scope,
      props: { userId: user.id, appId },
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    return authError(error);
  }
}

/** Revoke every grant (and so every access and refresh token) this account has given. */
export async function revokeAll(env, userId) {
  const count = await revokeGrants(env, userId, () => true);
  await removeAllApps(env.USAGE_DB, userId);
  return count;
}

/** Revoke one connection's grant, after it was disconnected in the app. */
export const revokeApp = (env, userId, appId) => revokeGrants(env, userId, (grant) => grant.metadata?.appId === appId);

async function revokeGrants(env, userId, matches) {
  const oauth = env.OAUTH_PROVIDER;
  let cursor;
  let count = 0;
  do {
    const list = await oauth.listUserGrants(userId, { cursor, limit: 100 });
    for (const grant of list.items.filter(matches)) {
      await oauth.revokeGrant(grant.id, userId);
      count += 1;
    }
    cursor = list.cursor;
  } while (cursor);
  return count;
}

/** GET and POST /connections: sign in to disconnect every agent app. */
export async function connections(request, env) {
  const form = `<form method="post">${signInFields()}
  <div class="row"><button class="primary" name="decision" value="revoke">Disconnect all</button></div></form>`;
  if (request.method === 'GET') {
    return page('Disconnect agent apps', `<h1>Disconnect agent apps</h1>
<p>Sign in to end every agent app’s connection to your account. To end just one, use Settings → Agent apps in FinanceOS.</p>${form}`);
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const body = await request.formData();
  const db = env.USAGE_DB;
  await ensureAuthSchema(db);
  const { user, error } = await checkLogin(db, String(body.get('login') || ''), String(body.get('password') || ''), ipOf(request));
  if (error) {
    return page('Disconnect agent apps', `<h1>Disconnect agent apps</h1><p class="error" role="alert">${esc(LOGIN_ERRORS[error])}</p>${form}`, error === 'locked' ? 429 : 401);
  }
  const count = await revokeAll(env, user.id);
  return page('Disconnected', `<h1>Disconnected</h1><p>${count ? `Ended ${count} connection${count === 1 ? '' : 's'}.` : 'No app was connected to this account.'} Tokens stop working right away.</p>`);
}

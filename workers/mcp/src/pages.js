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
import { isKnownHost, startUrl } from './apps.js';
import { isAllowed } from './store.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const SECURITY_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'",
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function page(title, body, status = 200, extraHeaders) {
  const headers = new Headers(extraHeaders);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f4ef; --card:#fff; --ink:#1d1b16; --muted:#6b665c; --line:#e3ded3; --accent:#2f6f5e; --bad:#a23b2a; }
  @media (prefers-color-scheme: dark) { :root { --bg:#14130f; --card:#1d1c17; --ink:#f1ede4; --muted:#a39d90; --line:#34312a; --accent:#6fc2a8; --bad:#f08b78; } }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--ink);
         font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; padding: 24px; }
  main { width:100%; max-width:420px; background:var(--card); border:1px solid var(--line); border-radius:20px; padding:28px; }
  h1 { font-size:22px; margin:0 0 8px; } p { margin:0 0 14px; color:var(--muted); }
  label { display:block; font-size:14px; margin:14px 0 6px; color:var(--muted); }
  input { width:100%; font-size:16px; padding:12px 14px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--ink); }
  summary { cursor:pointer; font-size:14px; color:var(--muted); margin-top:18px; } ul { margin:0 0 14px; padding-left:20px; color:var(--muted); }
  .row { display:flex; gap:10px; margin-top:22px; }
  button { flex:1; font-size:16px; padding:12px; border-radius:12px; border:1px solid var(--line); background:transparent; color:var(--ink); cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:600; }
  .error { color:var(--bad); font-weight:600; } .note { font-size:13px; } strong { color:var(--ink); }
</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers });
}

const ipOf = (request) => request.headers.get('CF-Connecting-IP') || 'local';

function signInFields() {
  return `<label for="login">Email or username</label>
  <input id="login" name="login" autocomplete="username" required maxlength="254" autocapitalize="none" spellcheck="false">
  <label for="password">Password</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="200">`;
}

// ── One-tap sign-in ───────────────────────────────────────────────────────────

const LINK_COOKIE = '__Host-fos_agent';
const linkCookie = (value, seconds) => `${LINK_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;
const readLinkCookie = (request) => (request.headers.get('Cookie') || '').split(/;\s*/)
  .find((c) => c.startsWith(`${LINK_COOKIE}=`))?.slice(LINK_COOKIE.length + 1) ?? null;

/** GET /start?to=claude&ticket=…: remember who you are for a few minutes, then open the agent app. */
export async function start(request, env) {
  const params = new URL(request.url).searchParams;
  const location = startUrl(params.get('to'), env.MCP_RESOURCE);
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

const buttons = (allow, value) => `<div class="row">
    <button name="decision" value="deny" formnovalidate>Deny</button>
    <button class="primary" name="decision" value="${value}">${allow}</button>
  </div>`;

function consentPage(details, handle, action, error, user) {
  const name = esc(details.clientName || 'An app');
  const origin = details.clientDomain
    ? `Published by <strong>${esc(details.clientDomain)}</strong>.`
    : 'This app registered itself, so its name is not verified.';
  return `<h1>Connect ${name} to FinanceOS</h1>
<p>${name} will be able to:</p>
<ul><li>see your bills, debts, transactions and pay links</li><li>mark bills paid, and add or change transactions</li></ul>
<p>It never gets your FinanceOS password or any bank login.</p>
<p class="note">${origin} Access goes to <strong>${esc(details.redirectHost)}</strong>.${details.redirectIsLoopback ? ' <strong>That is an app on your own computer.</strong> Only continue if you just started connecting from it.' : ''}</p>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
${user ? `<form method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  <p>Signed in as <strong>${esc(user.email)}</strong></p>
  ${buttons('Allow', 'allow')}
</form>` : ''}
${user ? '<details><summary>Not you? Use another account</summary>' : ''}
<form method="post" action="${esc(action)}">
  <input type="hidden" name="handle" value="${esc(handle)}">
  ${signInFields()}
  ${buttons('Sign in and allow', 'approve')}
</form>
${user ? '</details>' : ''}`;
}

const LOGIN_ERRORS = {
  wrong: 'That email or username and password don’t match.',
  locked: 'Too many tries. Wait 15 minutes and try again.',
  expired: 'That took a little too long. Sign in to finish.',
};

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
      const consent = await oauth.beginConsent(authRequest);
      return page('Connect to FinanceOS', consentPage(details, consent.handle, action, null, await linkedUser(request, env, details)), 200, consent.headers);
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
      return page('Connect to FinanceOS', consentPage(details, handle, action, LOGIN_ERRORS[error]), error === 'locked' ? 429 : 401);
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

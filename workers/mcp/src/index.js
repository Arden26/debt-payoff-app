/**
 * FinanceOS's remote MCP server for agent apps (Claude, Claude Duet, Muse), at https://<host>/mcp.
 *
 * OAuth 2.1 with PKCE and dynamic client registration (@cloudflare/workers-oauth-provider);
 * MCP over Streamable HTTP (createMcpHandler from the Cloudflare Agents SDK). See README.md for
 * how sign-in, the allowlist and revoking work.
 */
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from 'agents/mcp/server';
import { env as moduleEnv } from 'cloudflare:workers';
import { createServer } from './server.js';
import { checkApp } from '../../../server/connector.js';
import { authorize, connections, revokeAll, revokeApp, start } from './pages.js';
import { isAllowed } from './store.js';

const resource = moduleEnv.MCP_RESOURCE || 'https://financeos-mcp.spotterlink.app/mcp';
const host = new URL(resource).hostname;

const mcp = createMcpHandler(() => createServer(moduleEnv), {
  route: '/mcp',
  allowedHostnames: [host, 'localhost', '127.0.0.1'],
});

const unauthorized = () => new Response(JSON.stringify({ error: 'invalid_token' }), {
  status: 401,
  headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer error="invalid_token"', 'Cache-Control': 'no-store' },
});

const apiHandler = {
  async fetch(request, env, ctx) {
    const userId = ctx.props?.userId;
    if (!isAllowed(env, userId)) {
      // Taken off the allowlist since connecting: end its connections too.
      if (typeof userId === 'string' && userId) ctx.waitUntil(revokeAll(env, userId).catch(() => {}));
      return unauthorized();
    }
    // Disconnected in FinanceOS (Settings → Agent apps): this connection is over.
    let on;
    try { on = await checkApp(env.USAGE_DB, userId, ctx.props.appId); } catch { return new Response('Try again', { status: 503 }); }
    if (!on) {
      ctx.waitUntil(revokeApp(env, userId, ctx.props.appId).catch(() => {}));
      return unauthorized();
    }
    return mcp(request, env, ctx);
  },
};

const defaultHandler = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/authorize') return authorize(request, env);
    if (pathname === '/start') return start(request, env);
    if (pathname === '/connections') return connections(request, env);
    if (pathname === '/' && request.method === 'GET') {
      return new Response('FinanceOS MCP server. Add https://' + host + '/mcp in Claude → Settings → Connectors.\n', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return new Response('Not found', { status: 404 });
  },
};

const DAY = 86400;

export default new OAuthProvider({
  apiRoute: '/mcp',
  apiHandler,
  defaultHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  resourceMetadata: { resource },
  // Claude renews access tokens with the refresh token, which rotates on use. Each renewal writes
  // to KV (1,000 writes a day free, shared), so they last 8 hours. Disconnect and the allowlist are
  // checked on every call, so they still cut access at once.
  accessTokenTTL: Number(moduleEnv.MCP_ACCESS_TOKEN_TTL) || 8 * 3600,
  refreshTokenTTL: 90 * DAY,
  refreshTokenIdleTTL: 30 * DAY,
  // Logs the reason code only: never tokens, codes or request bodies.
  onError: ({ code, status }) => { console.warn('oauth error', code, status); },
});

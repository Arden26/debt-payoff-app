/**
 * POST /api/simplefin — bank data through SimpleFIN Bridge (read-only, flat $15/year paid by the
 * person to the Bridge, so unlike Plaid it costs the app owner nothing and every account may use it).
 * Body: { action, ... }
 *
 *   connect { setupToken }   → { linkId, institutions, accounts }  (claims the one-time token)
 *   sync    { linkId, force? } → { added, modified, removed, accounts, messages, needsLogin }
 *                               or { skipped: true, nextAt } when asked again within the hour
 *   remove  { linkId }        → { ok }
 *
 * The access URL (it holds the Bridge credentials) is stored encrypted in D1 and never leaves the
 * server. Calls are limited to one per hour per link, inside the Bridge's 24-a-day guideline.
 */
import {
  claimToken, fetchAccounts, shapeAccountSet, fetchWindow, SimplefinError, MIN_FETCH_GAP_MS, MAX_LINKS_PER_SCOPE,
  ensureSchema, countLinks, saveLink, getLink, markFetch, deleteLink, seal, unseal, simplefinScope,
} from '../../server/simplefin.js';

const MAX_BODY = 8 * 1024;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const isId = (v) => typeof v === 'string' && /^[a-f0-9]{8,64}$/.test(v);

function failure(err) {
  if (err instanceof SimplefinError) return json({ error: err.code }, err.status);
  return json({ error: 'server' }, 500);
}

export async function onRequestPost({ request, env, data: ctx }) {
  if (!env.USAGE_DB || !(env.SIMPLEFIN_TOKEN_KEY || env.SUPABASE_KEY)) return json({ error: 'not_configured' }, 503);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }

  const sessionId = ctx.account?.sessionId;
  if (typeof sessionId !== 'string' || sessionId.length < 6 || sessionId.length > 128) return json({ error: 'bad_session' }, 400);
  const db = env.USAGE_DB;
  const scope = await simplefinScope(sessionId);
  try { await ensureSchema(db); } catch { return json({ error: 'db' }, 503); }

  try {
    const { action } = body || {};
    if (action === 'connect') {
      if (typeof body.setupToken !== 'string' || !body.setupToken.trim()) return json({ error: 'bad_token' }, 400);
      if ((await countLinks(db, scope)) >= MAX_LINKS_PER_SCOPE) return json({ error: 'link_limit' }, 403);
      const access = await claimToken(body.setupToken);
      const linkId = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
      // Balances only: proves the access works and names the banks, without spending much quota.
      let shaped = { accounts: [], institutions: [], messages: [] };
      try { shaped = shapeAccountSet(await fetchAccounts(access, { balancesOnly: true })); } catch { /* still save: the token is used up */ }
      await saveLink(db, { linkId, scope, access: await seal(env, scope, access), label: shaped.institutions.join(', ').slice(0, 120) || null });
      return json({ linkId, institutions: shaped.institutions, accounts: shaped.accounts, messages: shaped.messages });
    }

    if (action === 'sync') {
      if (!isId(body.linkId)) return json({ error: 'bad_link' }, 400);
      const link = await getLink(db, scope, body.linkId);
      if (!link) return json({ error: 'unknown_item' }, 404);
      const now = Date.now();
      const gap = link.last_fetch ? now - link.last_fetch : Infinity;
      // Even "Sync now" waits 10 minutes; automatic syncs wait an hour.
      if (gap < (body.force ? 10 * 60 * 1000 : MIN_FETCH_GAP_MS)) {
        return json({ skipped: true, nextAt: link.last_fetch + (body.force ? 10 * 60 * 1000 : MIN_FETCH_GAP_MS) });
      }
      const access = await unseal(env, scope, link.access);
      await markFetch(db, link.link_id, { good: false, at: now });
      const set = await fetchAccounts(access, fetchWindow(link.last_good, now));
      const shaped = shapeAccountSet(set);
      await markFetch(db, link.link_id, { good: true, at: now });
      const { institutions: _i, ...result } = shaped;
      return json(result);
    }

    if (action === 'remove') {
      if (!isId(body.linkId)) return json({ error: 'bad_link' }, 400);
      await deleteLink(db, scope, body.linkId);
      return json({ ok: true });
    }

    return json({ error: 'bad_action' }, 400);
  } catch (err) {
    return failure(err);
  }
}

export function onRequestGet() {
  return json({ error: 'method_not_allowed' }, 405);
}

/**
 * Deleting an account and everything stored for it (Settings → Account → Delete account).
 *
 * Removes: the money data in Supabase, its daily backups, connected banks (also disconnected at
 * Plaid so nothing keeps syncing), sign-ins and sessions, usage counts, feedback, assistant
 * access, and the account itself. The owner's account can't be deleted from the app, so the
 * app can never be left without an admin.
 */
import { isOwner } from './auth.js';
import { plaidConfigured, plaidEnv, plaidScope, plaidCall, decryptToken, ensureSchema as ensurePlaidSchema } from './plaid.js';
import { simplefinScope } from './simplefin.js';
import { tellerScope } from './teller.js';
import { deletePushData } from './push.js';
import { deleteMailData } from './mail/store.js';

async function deleteSupabaseRow(env, sessionId, fetchImpl = fetch) {
  if (!env.SUPABASE_URL || !env.SUPABASE_KEY) return;
  const res = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/sessions?session_id=eq.${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}` },
  });
  if (!res.ok) throw new Error(`supabase ${res.status}`);
}

async function removeBanks(env, db, sessionId, fetchImpl = fetch) {
  await ensurePlaidSchema(db);
  const scope = await plaidScope(sessionId);
  const { results } = await db.prepare('SELECT item_id, token, env FROM plaid_items WHERE scope = ?1').bind(scope).all();
  if (plaidConfigured(env)) {
    for (const item of results || []) {
      if (item.env !== plaidEnv(env)) continue;
      try {
        await plaidCall(env, '/item/remove', { access_token: await decryptToken(env, scope, item.token) }, fetchImpl);
      } catch { /* already gone at Plaid, or Plaid is down: still forget it here */ }
    }
  }
  await db.prepare('DELETE FROM plaid_items WHERE scope = ?1').bind(scope).run();
}

/** Best-effort delete from a table that may not exist yet. */
async function del(db, sql, ...args) {
  try { await db.prepare(sql).bind(...args).run(); } catch (err) {
    if (!/no such table/i.test(String(err?.message))) throw err;
  }
}

/** Returns null when done, or an error code. */
export async function deleteAccount(env, account, { fetchImpl = fetch } = {}) {
  if (isOwner(env, account)) return 'owner';
  const db = env.USAGE_DB;
  const { userId, sessionId, email } = account;
  // Money data first: if that fails, nothing else is touched and the person can try again.
  if (sessionId) {
    await deleteSupabaseRow(env, sessionId, fetchImpl);
    await removeBanks(env, db, sessionId, fetchImpl);
    await del(db, 'DELETE FROM simplefin_links WHERE scope = ?1', await simplefinScope(sessionId));
    await del(db, 'DELETE FROM teller_enrollments WHERE scope = ?1', await tellerScope(sessionId));
    await del(db, 'DELETE FROM data_backups WHERE session_id = ?1', sessionId);
    await del(db, 'DELETE FROM push_cache WHERE session_id = ?1', sessionId); // reminders' copy (server/push.js)
  }
  await del(db, 'DELETE FROM feature_usage WHERE user_id = ?1', userId);
  await del(db, 'DELETE FROM auth_events WHERE user_id = ?1', userId);
  await del(db, 'DELETE FROM feedback WHERE user_id = ?1', userId);
  await del(db, 'DELETE FROM mcp_audit WHERE user_id = ?1', userId); // Claude connector history (workers/mcp)
  for (const table of ['agent_apps', 'agent_links', 'agent_data_tokens']) await del(db, `DELETE FROM ${table} WHERE user_id = ?1`, userId); // connected agent apps
  for (const table of ['paid_access', 'ai_access']) await del(db, `DELETE FROM ${table} WHERE email = ?1`, email);
  try { await deletePushData(db, userId); } catch { /* reminder devices: the run skips accounts that are gone */ }
  try { await deleteMailData(db, userId); } catch { /* no mail tables yet */ }
  await del(db, 'DELETE FROM trailhead_links WHERE user_id = ?1', userId);
  await del(db, 'DELETE FROM known_devices WHERE user_id = ?1', userId);
  await del(db, 'DELETE FROM recovery_codes WHERE user_id = ?1', userId);
  await db.prepare('DELETE FROM auth_sessions WHERE user_id = ?1').bind(userId).run();
  await db.prepare('DELETE FROM users WHERE id = ?1').bind(userId).run();
  return null;
}

/**
 * POST /api/save
 * Saves the signed-in account's data to Supabase (see _middleware.js).
 * Body: { data: object, baseAt?: number | null }
 *
 * `baseAt` is the updatedAt of the cloud copy the device last saw. The save only goes through if
 * the cloud still holds that copy; otherwise another device saved in between, and the reply is
 * 409 { conflict: true, data } with the cloud's copy so the device can merge both (see
 * src/utils/syncMerge.js) and save again. Without baseAt (older app versions) it saves as before.
 *
 * The first save of each day backs up what it replaces (see server/backups.js), and so does a
 * save sent with backupFirst: true.
 */
import { hasBackupToday, saveBackup } from '../../server/backups.js';
import { countTraffic } from '../../server/supabaseUse.js';

export const MAX_BODY_BYTES = 4 * 1024 * 1024;

export async function onRequestPost({ request, env, data: ctx }) {
  const SUPABASE_URL = env.SUPABASE_URL;
  const SUPABASE_KEY = env.SUPABASE_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY) return json({ ok: false, error: 'DB not configured' }, 503);

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (declaredLength > MAX_BODY_BYTES) return tooLarge();

  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return tooLarge();
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'Invalid JSON' }, 400);
  }

  const { data } = body || {};
  const hasBase = body && Object.prototype.hasOwnProperty.call(body, 'baseAt');
  const baseAt = hasBase && Number.isFinite(body.baseAt) ? body.baseAt : null;
  const sessionId = ctx.account.sessionId;

  if (!sessionId || typeof sessionId !== 'string' || sessionId.length > 128) {
    return json({ ok: false, error: 'Invalid sessionId' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json({ ok: false, error: 'Invalid data' }, 400);
  }

  const db = supabase(SUPABASE_URL, SUPABASE_KEY, env.USAGE_DB);
  const row = { data, updated_at: Math.floor(Date.now() / 1000) };
  const where = `session_id=eq.${encodeURIComponent(sessionId)}`;

  try {
    // A backup of what this save replaces, once a day. Never blocks the save itself.
    // `backupFirst`: the device is about to replace everything (import, restore, erase), so keep
    // a copy of what's there now as well.
    let current;
    const daily = env.USAGE_DB && !(await hasBackupToday(env.USAGE_DB, sessionId).catch(() => true));
    const moment = env.USAGE_DB && body.backupFirst === true;
    if (daily || moment) {
      current = await db.current(where);
      if (current?.data) {
        if (daily) await saveBackup(env.USAGE_DB, sessionId, current.data).catch(() => {});
        if (moment) await saveBackup(env.USAGE_DB, sessionId, current.data, new Date(), { moment: true }).catch(() => {});
      }
    }

    if (!hasBase) {
      await db.upsert({ session_id: sessionId, ...row });
      return json({ ok: true });
    }

    // Only replace the copy this device last saw.
    if (baseAt !== null) {
      const updated = await db.patch(`${where}&data->>updatedAt=eq.${baseAt}`, row);
      if (updated > 0) return json({ ok: true });
    }

    current = await db.current(where);
    const cloudAt = current?.data?.updatedAt ?? null;
    if (!current) {
      await db.upsert({ session_id: sessionId, ...row });
      return json({ ok: true });
    }
    // The same save arriving twice (a page-close save and a retry), or a cloud copy older than
    // change tracking: nothing to merge.
    if (cloudAt === data.updatedAt || (cloudAt === null && baseAt === null)) {
      await db.patch(where, row);
      return json({ ok: true });
    }
    return json({ ok: false, conflict: true, data: current.data }, 409);
  } catch {
    return json({ ok: false, error: 'DB error' }, 503);
  }
}

function supabase(url, key, usage) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const ok = (res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res; };
  return {
    async current(where) {
      const res = ok(await fetch(`${url}/rest/v1/sessions?${where}&select=data`, { headers }));
      const text = await res.text();
      await countTraffic(usage, text.length);
      const rows = JSON.parse(text);
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async patch(where, row) {
      const res = ok(await fetch(`${url}/rest/v1/sessions?${where}&select=session_id`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(row),
      }));
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) ? rows.length : 0;
    },
    async upsert(row) {
      ok(await fetch(`${url}/rest/v1/sessions`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row),
      }));
    },
  };
}

export async function onRequestOptions() {
  return new Response(null, { headers: corsHeaders() });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders('application/json') });
}

function tooLarge() {
  return json({ ok: false, error: 'Payload too large' }, 413);
}

function corsHeaders(contentType) {
  // Same-origin only (no Access-Control-Allow-Origin): other sites can't read these replies.
  const headers = { 'Cache-Control': 'no-store' };
  if (contentType) headers['Content-Type'] = contentType;
  return headers;
}

/**
 * GET /api/load
 * Loads the signed-in account's data from Supabase (see _middleware.js).
 * Returns: { data: object | null }
 */
import { countTraffic } from '../../server/supabaseUse.js';

export async function onRequestGet({ env, data: ctx, waitUntil }) {
  const SUPABASE_URL = env.SUPABASE_URL;
  const SUPABASE_KEY = env.SUPABASE_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return new Response(JSON.stringify({ data: null, error: 'DB not configured' }), {
      status: 503,
      headers: corsHeaders('application/json'),
    });
  }

  const sessionId = ctx.account.sessionId;

  if (!sessionId || typeof sessionId !== 'string' || sessionId.length > 128) {
    return new Response(JSON.stringify({ data: null, error: 'Invalid sessionId' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  let res;
  try {
    res = await fetch(
      `${SUPABASE_URL}/rest/v1/sessions?session_id=eq.${encodeURIComponent(sessionId)}&select=data`,
      {
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
        },
      }
    );
  } catch {
    res = null;
  }

  if (!res?.ok) {
    return new Response(JSON.stringify({ data: null, error: 'DB error' }), {
      status: 503,
      headers: corsHeaders('application/json'),
    });
  }

  const text = await res.text();
  const counted = countTraffic(env.USAGE_DB, text.length);
  if (waitUntil) waitUntil(counted);
  else await counted;
  const rows = JSON.parse(text);
  // data is JSONB in Supabase — already a parsed object, no JSON.parse needed
  const data = Array.isArray(rows) && rows.length > 0 ? rows[0].data : null;

  return new Response(JSON.stringify({ data }), {
    headers: corsHeaders('application/json'),
  });
}

export async function onRequestOptions() {
  return new Response(null, { headers: corsHeaders() });
}

function corsHeaders(contentType) {
  // Same-origin only (no Access-Control-Allow-Origin): other sites can't read these replies.
  const headers = { 'Cache-Control': 'no-store' };
  if (contentType) headers['Content-Type'] = contentType;
  return headers;
}

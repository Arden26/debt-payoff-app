/**
 * POST /api/save
 * Saves the signed-in account's data to Supabase (see _middleware.js).
 * Body: { data: object }
 */
const MAX_BODY_BYTES = 1024 * 1024;

export async function onRequestPost({ request, env, data: ctx }) {
  const SUPABASE_URL = env.SUPABASE_URL;
  const SUPABASE_KEY = env.SUPABASE_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'DB not configured' }), {
      status: 503,
      headers: corsHeaders('application/json'),
    });
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (declaredLength > MAX_BODY_BYTES) return tooLarge();

  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return tooLarge();
    body = JSON.parse(text);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  const { data } = body || {};
  const sessionId = ctx.account.sessionId;

  if (!sessionId || typeof sessionId !== 'string' || sessionId.length > 128) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid sessionId' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid data' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/sessions`, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_KEY,
        'Authorization': `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        // upsert: insert or update on primary key conflict
        'Prefer': 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        session_id: sessionId,
        data,
        updated_at: Math.floor(Date.now() / 1000),
      }),
    });
  } catch {
    res = null;
  }

  if (!res?.ok) {
    return new Response(JSON.stringify({ ok: false, error: 'DB error' }), {
      status: 503,
      headers: corsHeaders('application/json'),
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    headers: corsHeaders('application/json'),
  });
}

export async function onRequestOptions() {
  return new Response(null, { headers: corsHeaders() });
}

function tooLarge() {
  return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), {
    status: 413,
    headers: corsHeaders('application/json'),
  });
}

function corsHeaders(contentType) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (contentType) headers['Content-Type'] = contentType;
  return headers;
}

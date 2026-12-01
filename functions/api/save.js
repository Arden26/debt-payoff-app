/**
 * POST /api/save
 * Saves user data to Supabase keyed by anonymous session ID.
 * Body: { sessionId: string, data: object | null }
 */
export async function onRequestPost({ request, env }) {
  const SUPABASE_URL = env.SUPABASE_URL;
  const SUPABASE_KEY = env.SUPABASE_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return new Response(JSON.stringify({ ok: false, error: 'DB not configured' }), {
      status: 503,
      headers: corsHeaders('application/json'),
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  const { sessionId, data } = body;

  if (!sessionId || typeof sessionId !== 'string' || sessionId.length > 128) {
    return new Response(JSON.stringify({ ok: false, error: 'Invalid sessionId' }), {
      status: 400,
      headers: corsHeaders('application/json'),
    });
  }

  let res;
  if (data === null) {
    res = await fetch(
      `${SUPABASE_URL}/rest/v1/sessions?session_id=eq.${encodeURIComponent(sessionId)}`,
      {
        method: 'DELETE',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
        },
      }
    );
  } else {
    res = await fetch(
      `${SUPABASE_URL}/rest/v1/sessions`,
      {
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
          data: data,
          updated_at: Math.floor(Date.now() / 1000),
        }),
      }
    );
  }

  if (!res.ok) {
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

function corsHeaders(contentType) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  if (contentType) headers['Content-Type'] = contentType;
  return headers;
}

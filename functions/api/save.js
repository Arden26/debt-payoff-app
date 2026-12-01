/**
 * POST /api/save
 * Saves user data to Cloudflare D1 keyed by anonymous session ID.
 * Body: { sessionId: string, data: object }
 */
const MAX_BODY_BYTES = 1024 * 1024;

export async function onRequestPost({ request, env }) {
  if (!env.FINANCE_DB) {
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

  const { sessionId, data } = body || {};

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

  await env.FINANCE_DB
    .prepare('INSERT OR REPLACE INTO sessions (session_id, data, updated_at) VALUES (?, ?, unixepoch())')
    .bind(sessionId, JSON.stringify(data))
    .run();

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

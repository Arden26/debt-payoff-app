/**
 * The owner's own AI: Ollama on Arden's homelab, reached through a Cloudflare Tunnel whose
 * hostname is locked behind a Cloudflare Access service token (Arden's choice, Dec 8 2026:
 * money data should stay on their own machines).
 *
 * Turned on only when every LOCAL_AI_* secret below is set AND ASSISTANT_PRIMARY = "local".
 * Then the coach, CSV categorizing and the assistant (text) try the homelab first. If it's
 * offline, slow or gives an unusable answer, functions/api/ai.js falls back to Workers AI as
 * before, unless LOCAL_AI_FALLBACK = "none", which keeps everything on the homelab and shows
 * "your homelab isn't answering" instead.
 *
 * The tunnel is the existing "homelab-ai" one (ai.spotterlink.app → Ollama on 127.0.0.1:11434,
 * Access app "NutriVibe Private AI"); FinanceOS gets its own service token on that Access app.
 *
 * Secrets (Cloudflare Pages → Settings → Variables, production only):
 *   LOCAL_AI_URL            https://ai.spotterlink.app  (https only)
 *   LOCAL_AI_CLIENT_ID      Access service token client id
 *   LOCAL_AI_CLIENT_SECRET  Access service token client secret
 *   ASSISTANT_PRIMARY       "local"
 * Set all four as Secrets, not plain variables: plain ones that aren't in wrangler.toml were gone
 * from the live app by Dec 24 2026, which silently sent every question to the cloud.
 * Optional:
 *   LOCAL_AI_MODEL          Ollama model name (default "financeos": a Modelfile over llama3.1:8b with num_ctx 12288)
 *   LOCAL_AI_FALLBACK       "workers" (default) or "none"
 *   LOCAL_AI_MAX_FACTS      assistant facts budget in characters, default 12000 (4000-26000)
 *   LOCAL_AI_KEY            key for the AgentOS address (server/aiRoute.js); unused until switched on there
 *   LOCAL_AI_TIMEOUT_MS     per call, default 45000 (no first word in 25 s also gives up)
 *
 * Nothing from the request is logged or stored here.
 */

export const LOCAL_DEFAULT_MODEL = 'financeos';
// Dec 8 2026 (llama3.2:3b on the GTX 1060, 12k-char facts): ~10-14 s to the first word, 21-28 s
// in all. Give up well before that doubles, so the cloud fallback still has time to answer
// inside the app's 150 s wait. (Dec 25 2026: cut from 60 s and 35 s, so a stuck homelab doesn't
// feel like an endless "Still thinking".)
export const LOCAL_TIMEOUT_MS = 45_000;
/** No first word by then: the homelab is busy (another app's model loading) or stuck. */
export const LOCAL_FIRST_TOKEN_MS = 25_000;
/**
 * The assistant's facts are cut to this many characters for the homelab (cloud: 26,000). Reading
 * the prompt is most of the wait on its GPU: ~9,750 tokens took ~30 s to the first word on
 * llama3.2:3b and ~60 s on llama3.1:8b (Dec 8 2026). The longest lists (recent entries) go first.
 */
export const LOCAL_MAX_FACTS = 12000;
/** Extra output allowance on the homelab over the cloud model's (chat: 1200 → 1500 tokens). */
export const LOCAL_EXTRA_TOKENS = 300;
export const localMaxFacts = (env) => num(env?.LOCAL_AI_MAX_FACTS, LOCAL_MAX_FACTS, 4000, 26000);

const num = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

/** The homelab's base URL, or null when it isn't a plain https URL. */
export function localBase(env) {
  try {
    const url = new URL(String(env?.LOCAL_AI_URL || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export const localConfigured = (env) =>
  Boolean(localBase(env) && env.LOCAL_AI_CLIENT_ID && env.LOCAL_AI_CLIENT_SECRET);

/** Homelab first for every AI task (photos excepted: Ollama's default models can't read them). */
export const localFirst = (env) => localConfigured(env) && env.ASSISTANT_PRIMARY === 'local';

/** Strict privacy: never fall back to a cloud model. */
export const localOnly = (env) => localFirst(env) && env.LOCAL_AI_FALLBACK === 'none';

export const localModel = (env) => String(env?.LOCAL_AI_MODEL || LOCAL_DEFAULT_MODEL).slice(0, 80);

/** Ollama itself, at LOCAL_AI_URL. server/aiRoute.js has the newer address with its own key. */
const homelabRoute = (env) => ({
  base: localBase(env),
  model: localModel(env),
  headers: {
    'Content-Type': 'application/json',
    'CF-Access-Client-Id': env.LOCAL_AI_CLIENT_ID,
    'CF-Access-Client-Secret': env.LOCAL_AI_CLIENT_SECRET,
  },
});

/**
 * One chat call to Ollama through its OpenAI-compatible endpoint (/v1/chat/completions: the
 * tunnel only lets /v1/models and /v1/chat/completions through) with structured output. Streams
 * the reply, so response headers arrive with the first token and long answers aren't cut off by
 * a proxy. `messages` are { role, content } (photos are never sent here). Returns
 * { text, model, usage: { prompt_tokens, completion_tokens } } or throws. `onText` gets everything
 * written so far, each time more arrives.
 *
 * The context window isn't settable per request on this endpoint: the homelab serves a model
 * (default "financeos") created from a Modelfile with num_ctx 12288, since the assistant's facts
 * need ~9k tokens and Ollama's default would silently cut them.
 */
export async function runLocal(env, messages, schema, { temperature = 0.2, maxTokens = 900, fetchImpl = fetch, route = homelabRoute(env), onText } = {}) {
  const { base, model, headers } = route;
  if (!base) throw new Error('local_not_configured');
  const total = num(env.LOCAL_AI_TIMEOUT_MS, LOCAL_TIMEOUT_MS, 5_000, 300_000);
  const controller = new AbortController();
  const stop = (why) => () => controller.abort(new Error(why));
  const totalTimer = setTimeout(stop('local_timeout'), total);
  let firstTimer = setTimeout(stop('local_no_first_token'), Math.min(LOCAL_FIRST_TOKEN_MS, total));
  try {
  const res = await fetchImpl(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: messages.map((m) => ({ role: m.role, content: String(m.content ?? '') })),
      stream: true,
      stream_options: { include_usage: true },
      temperature,
      max_tokens: maxTokens,
      response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } },
    }),
    redirect: 'manual', // an Access login page means the token is wrong: don't follow it
    signal: controller.signal,
  });
  if (!res.ok) throw new Error(`local_http_${res.status}`);
  if (!/event-stream|json/i.test(res.headers.get('content-type') || '')) throw new Error('local_not_ollama');

  let text = '';
  let usage = null;
  let finished = false;
  let buffered = '';
  const decoder = new TextDecoder();
  const take = (line) => {
    const t = line.trim();
    if (!t.startsWith('data:')) return;
    const data = t.slice(5).trim();
    if (data === '[DONE]') { finished = true; return; }
    const chunk = JSON.parse(data);
    if (chunk.error) throw new Error('local_model_error');
    const choice = chunk.choices?.[0];
    const piece = choice?.delta?.content ?? '';
    if (piece && firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
    text += piece;
    if (piece) onText?.(text);
    if (choice?.finish_reason) {
      if (choice.finish_reason === 'length') throw new Error('local_too_long');
      finished = true;
    }
    if (chunk.usage) usage = { prompt_tokens: chunk.usage.prompt_tokens ?? null, completion_tokens: chunk.usage.completion_tokens ?? null };
  };
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffered.indexOf('\n')) >= 0) {
      take(buffered.slice(0, nl));
      buffered = buffered.slice(nl + 1);
    }
  }
  take(buffered + decoder.decode());
  if (!finished) throw new Error('local_incomplete');
  if (!text.trim()) throw new Error('local_empty');
  return { text, model, usage };
  } finally {
    clearTimeout(totalTimer);
    if (firstTimer) clearTimeout(firstTimer);
  }
}

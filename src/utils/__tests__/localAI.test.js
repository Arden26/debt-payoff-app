import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { localBase, localConfigured, localFirst, localOnly, runLocal, LOCAL_DEFAULT_MODEL } from '../../../server/localAI.js';

const { onRequestPost } = await import('../../../functions/api/ai.js');

/** Minimal in-memory stand-in for the D1 statements aiBudget.js runs (as in aiFallback.test.js). */
function fakeD1() {
  const rows = new Map();
  const get = (day, scope) => rows.get(`${day}|${scope}`);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async run() { return this.first(); },
    async first() {
      const [day, b, c] = args;
      if (sql.startsWith('CREATE')) return null;
      if (sql.startsWith('INSERT')) {
        const scope = sql.includes("'*'") ? '*' : b;
        if (!get(day, scope)) rows.set(`${day}|${scope}`, { neurons: 0, calls: 0 });
        return null;
      }
      if (sql.includes('SET calls = calls + 1 WHERE day = ?1 AND scope = ?2 AND calls < ?3')) {
        const r = get(day, b);
        if (r.calls >= c) return null;
        r.calls += 1;
        return { calls: r.calls };
      }
      if (sql.includes('SET neurons = neurons + ?2, calls = calls + 1')) {
        const r = get(day, '*');
        if (r.neurons + b > c) return null;
        r.neurons += b; r.calls += 1;
        return { neurons: r.neurons };
      }
      if (sql.includes('SET calls = calls - 1')) { get(day, b).calls -= 1; return null; }
      if (sql.includes('MAX(0, neurons + ?2)')) { const r = get(day, '*'); r.neurons = Math.max(0, r.neurons + b); return null; }
      if (sql.startsWith('SELECT neurons')) return get(day, '*') ? { neurons: get(day, '*').neurons } : null;
      throw new Error(`unexpected SQL: ${sql}`);
    },
  });
  return { prepare: (sql) => stmt(sql), batch: async (list) => Promise.all(list.map((s) => s.run())), rows };
}

const SECRETS = {
  LOCAL_AI_URL: 'https://ollama.example.com/',
  LOCAL_AI_CLIENT_ID: 'id.access',
  LOCAL_AI_CLIENT_SECRET: 'secret',
  ASSISTANT_PRIMARY: 'local',
};
const GOOD = { reply: 'Tap Add to save it.', proposals: [{ kind: 'add_recurring', name: 'Netflix', amount: 15.49, frequency: 'monthly' }] };

/** An Ollama /v1/chat/completions streaming (SSE) response: the JSON answer over a few chunks. */
function ollamaStream(answer, { split = 3, finish = 'stop', done = true } = {}) {
  const text = JSON.stringify(answer);
  const size = Math.ceil(text.length / split);
  const events = [];
  for (let i = 0; i < text.length; i += size) events.push({ choices: [{ index: 0, delta: { content: text.slice(i, i + size) }, finish_reason: null }] });
  if (finish) events.push({ choices: [{ index: 0, delta: {}, finish_reason: finish }] });
  events.push({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 60 } });
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + (done ? 'data: [DONE]\n\n' : '');
  // Cut the bytes mid-line too, as a real network stream can.
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream({
    start(c) { for (let i = 0; i < bytes.length; i += 17) c.enqueue(bytes.slice(i, i + 17)); c.close(); },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

describe('localAI config', () => {
  it('needs an https URL and both Access token halves', () => {
    expect(localBase({ LOCAL_AI_URL: 'https://a.example.com/x/' })).toBe('https://a.example.com/x');
    expect(localBase({ LOCAL_AI_URL: 'http://a.example.com' })).toBeNull();
    expect(localBase({ LOCAL_AI_URL: 'https://u:p@a.example.com' })).toBeNull();
    expect(localConfigured({ ...SECRETS, LOCAL_AI_CLIENT_SECRET: '' })).toBe(false);
    expect(localConfigured(SECRETS)).toBe(true);
  });

  it('is only first when ASSISTANT_PRIMARY is "local", and only strict with fallback "none"', () => {
    expect(localFirst({ ...SECRETS, ASSISTANT_PRIMARY: '' })).toBe(false);
    expect(localFirst(SECRETS)).toBe(true);
    expect(localOnly(SECRETS)).toBe(false);
    expect(localOnly({ ...SECRETS, LOCAL_AI_FALLBACK: 'none' })).toBe(true);
  });
});

describe('runLocal', () => {
  it('sends the Access token and the schema, and joins the stream', async () => {
    const fetchImpl = vi.fn(async () => ollamaStream(GOOD));
    const r = await runLocal(SECRETS, [{ role: 'system', content: 's' }, { role: 'user', content: 'q', images: [{}] }], { type: 'object' }, { fetchImpl, maxTokens: 50 });
    expect(JSON.parse(r.text)).toEqual(GOOD);
    expect(r.model).toBe(LOCAL_DEFAULT_MODEL);
    expect(r.usage).toEqual({ prompt_tokens: 900, completion_tokens: 60 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://ollama.example.com/v1/chat/completions');
    expect(init.headers['CF-Access-Client-Id']).toBe('id.access');
    expect(init.headers['CF-Access-Client-Secret']).toBe('secret');
    expect(init.redirect).toBe('manual');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ model: 'financeos', stream: true, max_tokens: 50, response_format: { type: 'json_schema', json_schema: { schema: { type: 'object' } } } });
    expect(sent.messages[1]).toEqual({ role: 'user', content: 'q' }); // never sends photos
  });

  it('throws on an Access login page, an HTTP error or a cut-off stream', async () => {
    const html = async () => new Response('<html>login</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    await expect(runLocal(SECRETS, [], {}, { fetchImpl: html })).rejects.toThrow('local_not_ollama');
    await expect(runLocal(SECRETS, [], {}, { fetchImpl: async () => new Response('', { status: 530 }) })).rejects.toThrow('local_http_530');
    const cut = async () => ollamaStream(GOOD, { finish: null, done: false });
    await expect(runLocal(SECRETS, [], {}, { fetchImpl: cut })).rejects.toThrow('local_incomplete');
    const long = async () => ollamaStream(GOOD, { finish: 'length' });
    await expect(runLocal(SECRETS, [], {}, { fetchImpl: long })).rejects.toThrow('local_too_long');
  });
});

describe('runLocal time limits', () => {
  /** A fetch that never sends a word until aborted. */
  const hang = vi.fn((url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  }));

  it('gives up when no first word arrives in 25 s', async () => {
    vi.useFakeTimers();
    try {
      const p = runLocal(SECRETS, [], {}, { fetchImpl: hang });
      const check = expect(p).rejects.toThrow('local_no_first_token');
      await vi.advanceTimersByTimeAsync(25_000);
      await check;
    } finally { vi.useRealTimers(); }
  });

  it('gives up after the total limit even while words are arriving', async () => {
    vi.useFakeTimers();
    try {
      const drip = vi.fn((url, init) => Promise.resolve(new Response(new ReadableStream({
        start(c) {
          const tick = setInterval(() => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'x' } }] })}\n\n`)), 1000);
          init.signal.addEventListener('abort', () => { clearInterval(tick); c.error(init.signal.reason); });
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } })));
      const p = runLocal({ ...SECRETS, LOCAL_AI_TIMEOUT_MS: '20000' }, [], {}, { fetchImpl: drip });
      const check = expect(p).rejects.toThrow('local_timeout');
      await vi.advanceTimersByTimeAsync(20_000);
      await check;
    } finally { vi.useRealTimers(); }
  });
});

describe('/api/ai with the homelab first', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });
  let aiRun;
  beforeEach(() => {
    aiRun = vi.fn(async () => ({ response: GOOD, usage: { prompt_tokens: 100, completion_tokens: 50 } }));
  });

  async function call(env, body = { action: 'chat', facts: { today: '2026-12-08' }, messages: [{ role: 'user', content: 'Add Netflix 15.49 monthly' }] }) {
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify(body) });
    const db = fakeD1();
    const res = await onRequestPost({ request, env: { USAGE_DB: db, AI: { run: aiRun }, ...env }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    return { status: res.status, body: await res.json(), db };
  }

  it('answers from the homelab and never calls Workers AI', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream(GOOD));
    const r = await call(SECRETS);
    expect(r.status).toBe(200);
    expect(r.body.model).toBe(`local:${LOCAL_DEFAULT_MODEL}`);
    expect(r.body.chat.proposals[0]).toMatchObject({ kind: 'add_recurring', name: 'Netflix' });
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('falls back to Workers AI when the homelab is offline, counting the question once', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 530 }));
    const r = await call(SECRETS);
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/gpt-oss/);
    expect(aiRun).toHaveBeenCalledTimes(1);
    const perAccount = [...r.db.rows.entries()].filter(([k]) => !k.endsWith('|*')).map(([, v]) => v.calls);
    expect(perAccount).toEqual([1]);
  });

  it('falls back when the homelab answer is unusable', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream({ nonsense: true }));
    const r = await call(SECRETS);
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/gpt-oss/);
  });

  it('with LOCAL_AI_FALLBACK "none", says the homelab is offline instead of using the cloud', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('network'); });
    const r = await call({ ...SECRETS, LOCAL_AI_FALLBACK: 'none' });
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('homelab_offline');
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('a homelab answer that only claims a change goes to the cloud, or gets a note in strict mode', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream({ reply: 'Done! I added Netflix.', proposals: [] }));
    const cloud = await call(SECRETS);
    expect(cloud.body.model).toMatch(/gpt-oss/);
    aiRun.mockClear();
    const strict = await call({ ...SECRETS, LOCAL_AI_FALLBACK: 'none' });
    expect(strict.status).toBe(200);
    expect(strict.body.chat.reply).toMatch(/^This answer didn’t change anything/);
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('sends photos to the cloud model as before, or refuses them in strict mode', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream(GOOD));
    const photo = { action: 'chat', facts: {}, messages: [{ role: 'user', content: 'What is this bill?', images: [{ type: 'image/png', data: 'iVBORw0KGgo=' }] }] };
    const r = await call(SECRETS, photo);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(aiRun.mock.calls[0][0]).toMatch(/scout/);
    expect(r.status).toBe(200);
    const strict = await call({ ...SECRETS, LOCAL_AI_FALLBACK: 'none' }, photo);
    expect(strict.status).toBe(422);
    expect(strict.body.error).toBe('photos_need_cloud');
  });

  it('sends the homelab a shorter version of the facts, and the cloud fallback the full one', async () => {
    const recent = Array.from({ length: 120 }, (_, i) => `2026-11-${String(1 + (i % 28)).padStart(2, '0')} -${i}.00 Merchant number ${i} [Food]`);
    const big = { action: 'chat', facts: { today: '2026-12-08', behind: [{ name: 'Transworld Schools', daysBehind: 190 }], history: { recent } }, messages: [{ role: 'user', content: 'What should I pay?' }] };
    let localPrompt = '';
    globalThis.fetch = vi.fn(async (url, init) => { localPrompt = JSON.parse(init.body).messages[0].content; return new Response('', { status: 503 }); });
    let cloudPrompt = '';
    aiRun = vi.fn(async (id, input) => { cloudPrompt = input.messages[0].content; return { response: GOOD }; });
    const r = await call({ ...SECRETS, LOCAL_AI_MAX_FACTS: '4000' }, big);
    expect(r.status).toBe(200);
    expect(localPrompt).toContain('Transworld Schools');
    expect(localPrompt.length).toBeLessThan(cloudPrompt.length - 2000);
    expect(cloudPrompt).toContain('Merchant number 119');
  });

  it('gives the homelab more room to finish than the cloud model', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream(GOOD));
    await call(SECRETS);
    expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body).max_tokens).toBe(1500);
  });

  it('falls back to the cloud when the homelab answer is cut off', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream(GOOD, { finish: 'length' }));
    const r = await call(SECRETS);
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/gpt-oss/);
  });

  it('runs CSV categorizing on the homelab too', async () => {
    globalThis.fetch = vi.fn(async () => ollamaStream({ results: [{ i: 0, category: 'Food' }] }));
    const r = await call(SECRETS, { action: 'categorize', items: [{ name: 'Trader Joes', type: 'expense' }] });
    expect(r.status).toBe(200);
    expect(r.body.categories).toEqual({ 0: 'Food' });
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('is off without ASSISTANT_PRIMARY = "local": Workers AI as today', async () => {
    globalThis.fetch = vi.fn();
    const r = await call({ ...SECRETS, ASSISTANT_PRIMARY: '' });
    expect(r.status).toBe(200);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

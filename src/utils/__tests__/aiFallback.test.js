import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../server/claudeChat.js', async (orig) => ({
  ...(await orig()),
  runHaikuChat: vi.fn(),
}));
const { runHaikuChat, strictSchema, CLAUDE_CHAT_SCHEMA, HAIKU_MODEL } = await import('../../../server/claudeChat.js');
const realChat = (await vi.importActual('../../../server/claudeChat.js')).runHaikuChat;
const { onRequestPost } = await import('../../../functions/api/ai.js');

/** Minimal in-memory stand-in for the D1 statements aiBudget.js runs. */
function fakeD1() {
  const rows = new Map(); // `${day}|${scope}` -> { neurons, calls }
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


const body = { action: 'chat', facts: { today: '2026-12-07' }, messages: [{ role: 'user', content: 'Add Netflix 15.49 monthly' }] };
const GOOD = JSON.stringify({ reply: 'Tap Add to save it.', proposals: [{ kind: 'add_recurring', name: 'Netflix', amount: 15.49, frequency: 'monthly' }] });

async function call(env) {
  const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify(body) });
  const res = await onRequestPost({ request, env: { USAGE_DB: fakeD1(), ...env }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
  return { status: res.status, body: await res.json() };
}
const busyAI = { run: async () => { throw new Error('3040: capacity'); } };

describe('assistant: Llama first, Haiku as backup', () => {
  beforeEach(() => runHaikuChat.mockReset());

  it('answers with Llama when it works, without touching Haiku', async () => {
    const ai = { run: async () => ({ response: JSON.parse(GOOD), usage: { prompt_tokens: 100, completion_tokens: 50 } }) };
    const r = await call({ AI: ai, ANTHROPIC_API_KEY: 'k' });
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/llama/);
    expect(runHaikuChat).not.toHaveBeenCalled();
  });

  it('falls back to Haiku when Llama is busy', async () => {
    runHaikuChat.mockResolvedValue(GOOD);
    const r = await call({ AI: busyAI, ANTHROPIC_API_KEY: 'k' });
    expect(r.status).toBe(200);
    expect(r.body.model).toBe(HAIKU_MODEL);
    expect(r.body.chat.proposals[0]).toMatchObject({ kind: 'add_recurring', name: 'Netflix' });
    const [key, messages] = runHaikuChat.mock.calls[0];
    expect(key).toBe('k');
    expect(messages[0].role).toBe('system');
  });

  it('falls back when Llama gives an unusable answer', async () => {
    runHaikuChat.mockResolvedValue(GOOD);
    const r = await call({ AI: { run: async () => ({ response: 'garbage' }) }, ANTHROPIC_API_KEY: 'k' });
    expect(r.body.model).toBe(HAIKU_MODEL);
  });

  it('without a key, says busy like before', async () => {
    const r = await call({ AI: busyAI });
    expect(r).toMatchObject({ status: 503, body: { error: 'busy' } });
    expect(runHaikuChat).not.toHaveBeenCalled();
  });

  it('never falls back for the coach', async () => {
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify({ action: 'coach', snapshot: { income: 3000, debts: [] } }) });
    const res = await onRequestPost({ request, env: { USAGE_DB: fakeD1(), AI: busyAI, ANTHROPIC_API_KEY: 'k' }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    expect(res.status).toBe(503);
    expect(runHaikuChat).not.toHaveBeenCalled();
  });
});

describe('who may use the assistant', () => {
  it('refuses accounts the owner has not added', async () => {
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify(body) });
    const res = await onRequestPost({ request, env: { USAGE_DB: fakeD1(), AI: busyAI }, data: { account: { sessionId: 'session-456', email: 'friend@example.com', role: 'user' } } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'not_allowed' });
  });
});

describe('Haiku request', () => {
  it('uses a strict schema and the right request shape', async () => {
    expect(CLAUDE_CHAT_SCHEMA.additionalProperties).toBe(false);
    expect(CLAUDE_CHAT_SCHEMA.properties.proposals.items.additionalProperties).toBe(false);
    expect(strictSchema({ type: 'string' })).toEqual({ type: 'string' });
    const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: GOOD }] });
    const text = await realChat('k', [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hi' }], { client: { messages: { create } } });
    expect(text).toBe(GOOD);
    const req = create.mock.calls[0][0];
    expect(req).toMatchObject({ model: 'claude-haiku-5-5', system: 'SYS', messages: [{ role: 'user', content: 'hi' }] });
    expect(req.output_config.format.type).toBe('json_schema');
    expect(req.temperature).toBeUndefined();
    const refuse = vi.fn().mockResolvedValue({ stop_reason: 'refusal', content: [] });
    await expect(realChat('k', [{ role: 'system', content: 'S' }, { role: 'user', content: 'x' }], { client: { messages: { create: refuse } } })).rejects.toThrow();
  });
});

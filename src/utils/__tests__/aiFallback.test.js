import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../server/claudeChat.js', async (orig) => ({
  ...(await orig()),
  runHaikuChat: vi.fn(),
}));
const { runHaikuChat, strictSchema, CLAUDE_CHAT_SCHEMA, HAIKU_MODEL } = await import('../../../server/claudeChat.js');
const realChat = (await vi.importActual('../../../server/claudeChat.js')).runHaikuChat;
const { onRequestPost, CHAT_TRY_MS } = await import('../../../functions/api/ai.js');
const { claimsUnmadeChange, UNCHANGED_NOTE } = await import('../../../server/aiPrompts.js');
const { modelChain } = await import('../../../server/aiBudget.js');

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

  it('answers with the free model when it works, without touching Haiku', async () => {
    const ai = { run: async () => ({ response: JSON.parse(GOOD), usage: { prompt_tokens: 100, completion_tokens: 50 } }) };
    const r = await call({ AI: ai, ANTHROPIC_API_KEY: 'k' });
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/gpt-oss/);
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

describe('photos and which model answers', () => {
  beforeEach(() => runHaikuChat.mockReset());
  const img = { type: 'image/jpeg', data: 'QUJDRA==' };
  async function send(env, messages) {
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify({ action: 'chat', facts: { today: '2026-12-07' }, messages }) });
    const res = await onRequestPost({ request, env: { USAGE_DB: fakeD1(), ...env }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    return { status: res.status, body: await res.json() };
  }

  it('a photo goes to Llama 4 Scout as an image_url part; text-only goes to GPT-OSS', async () => {
    const calls = [];
    const ai = { run: async (id, input) => { calls.push({ id, input }); return { response: JSON.parse(GOOD), usage: { prompt_tokens: 100, completion_tokens: 50 } }; } };
    const r = await send({ AI: ai }, [{ role: 'user', content: 'Log this receipt', images: [img] }]);
    expect(r.status).toBe(200);
    expect(calls[0].id).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    const last = calls[0].input.messages.at(-1);
    expect(last.content[0]).toEqual({ type: 'text', text: 'Log this receipt' });
    expect(last.content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJDRA==' } });
    expect(calls[0].input.messages[0].images).toBeUndefined();
    await send({ AI: ai }, [{ role: 'user', content: 'How was last week?' }]);
    expect(calls[1].id).toBe('@cf/openai/gpt-oss-120b');
    expect(typeof calls[1].input.messages.at(-1).content).toBe('string');
  });

  it('The free model stays first even with a Claude key, unless ASSISTANT_PRIMARY is claude', async () => {
    const ai = { run: async () => ({ response: JSON.parse(GOOD), usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
    expect((await send({ AI: ai, ANTHROPIC_API_KEY: 'k' }, [{ role: 'user', content: 'hi' }])).body.model).toMatch(/gpt-oss/);
    expect(runHaikuChat).not.toHaveBeenCalled();
    runHaikuChat.mockResolvedValue(GOOD);
    const r = await send({ AI: ai, ANTHROPIC_API_KEY: 'k', ASSISTANT_PRIMARY: 'claude' }, [{ role: 'user', content: 'hi', images: [img] }]);
    expect(r.body.model).toBe(HAIKU_MODEL);
    expect(runHaikuChat.mock.calls[0][1].at(-1).images).toEqual([img]);
  });

  it('Claude first, but its answer is unusable: Workers AI answers instead', async () => {
    runHaikuChat.mockResolvedValue('not json');
    const ai = { run: async () => ({ response: JSON.parse(GOOD), usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
    const r = await send({ AI: ai, ANTHROPIC_API_KEY: 'k', ASSISTANT_PRIMARY: 'claude' }, [{ role: 'user', content: 'hi' }]);
    expect(r.status).toBe(200);
    expect(r.body.model).toMatch(/gpt-oss/);
    expect(runHaikuChat).toHaveBeenCalledTimes(1); // not tried a second time as the backup
  });

  it('Haiku sends photos as base64 image blocks before the text', async () => {
    const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: GOOD }] });
    await realChat('k', [{ role: 'system', content: 'S' }, { role: 'user', content: 'what is this', images: [img] }], { client: { messages: { create } } });
    const req = create.mock.calls[0][0];
    expect(req.messages[0].content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJDRA==' } },
      { type: 'text', text: 'what is this' },
    ]);
    expect(req.output_config.effort).toBe('medium');
  });

  it('nothing from the chat is written to the database, only counters', async () => {
    const db = fakeD1();
    const ai = { run: async () => ({ response: JSON.parse(GOOD), usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify({ action: 'chat', facts: { today: '2026-12-07', secret: 'my balance' }, messages: [{ role: 'user', content: 'private question', images: [img] }] }) });
    await onRequestPost({ request, env: { USAGE_DB: db, AI: ai }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    const stored = JSON.stringify([...db.rows.entries()]);
    expect(stored).not.toMatch(/private|balance|QUJD|session-123/);
  });
});

describe('assistant: one retry and forgiving parsing (Dec 8 2026 "Something went wrong" fix)', () => {
  beforeEach(() => runHaikuChat.mockReset());

  it('asks another model after an error, with no Haiku key', async () => {
    let n = 0;
    const ai = { run: async () => { n += 1; if (n === 1) throw new Error('5024: JSON Mode couldn\'t be met'); return { response: JSON.parse(GOOD), usage: { prompt_tokens: 10, completion_tokens: 5 } }; } };
    const r = await call({ AI: ai });
    expect(r.status).toBe(200);
    expect(n).toBe(2);
  });

  it('asks another model after an unusable answer', async () => {
    let n = 0;
    const ai = { run: async () => { n += 1; return { response: n === 1 ? { nope: 1 } : JSON.parse(GOOD) }; } };
    const r = await call({ AI: ai });
    expect(r.status).toBe(200);
    expect(n).toBe(2);
  });

  it('does not retry a busy model: tries each backup model once, then says busy', async () => {
    const ids = [];
    const ai = { run: async (id) => { ids.push(id); throw new Error('3040: capacity'); } };
    const r = await call({ AI: ai });
    expect(r.status).toBe(503);
    expect(r.body.error).toBe('busy');
    expect(ids).toEqual(modelChain('chat').map((m) => m.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('accepts JSON wrapped in prose or a code fence', async () => {
    const fenced = { run: async () => ({ response: 'Sure!\n```json\n' + GOOD + '\n```' }) };
    const r = await call({ AI: fenced });
    expect(r.status).toBe(200);
    expect(r.body.chat.proposals[0].kind).toBe('add_recurring');
  });
});

describe('backup models when the free model is busy (Dec 19 2026)', () => {
  beforeEach(() => runHaikuChat.mockReset());
  const ok = { response: JSON.parse(GOOD), usage: { prompt_tokens: 100, completion_tokens: 50 } };

  it('answers with the next model when the first is busy', async () => {
    const ids = [];
    const ai = { run: async (id) => { ids.push(id); if (id.includes('gpt-oss')) throw new Error('3040: Capacity temporarily exceeded'); return ok; } };
    const db = fakeD1();
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify(body) });
    const res = await onRequestPost({ request, env: { USAGE_DB: db, AI: ai }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    const out = await res.json();
    expect(res.status).toBe(200);
    expect(out.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    expect(ids).toHaveLength(2);
    // Counted once as one of today's questions, not once per model tried.
    const perSession = [...db.rows.entries()].filter(([k]) => !k.endsWith('|*'));
    expect(perSession.map(([, v]) => v.calls)).toEqual([1]);
  });

  it('a backup model gets the JSON shape spelled out; Mistral uses guided_json', async () => {
    const calls = [];
    const ai = { run: async (id, input) => { calls.push({ id, input }); if (!id.includes('mistral')) throw new Error('3040: capacity'); return { response: GOOD }; } };
    const r = await call({ AI: ai });
    expect(r.status).toBe(200);
    expect(r.body.model).toContain('mistral');
    const first = calls[0];
    const last = calls.at(-1);
    expect(first.input.response_format.type).toBe('json_schema');
    expect(first.input.messages[0].content).not.toContain('Answer with only one JSON object');
    expect(last.input.guided_json).toBeTruthy();
    expect(last.input.response_format).toBeUndefined();
    expect(last.input.messages[0].content).toContain('Answer with only one JSON object');
  });

  it('every model busy, with a Claude key: Haiku is the last backup', async () => {
    runHaikuChat.mockResolvedValue(GOOD);
    const r = await call({ AI: busyAI, ANTHROPIC_API_KEY: 'k' });
    expect(r.body.model).toBe(HAIKU_MODEL);
  });

  it('photos stay on models that read images', async () => {
    const ids = [];
    const ai = { run: async (id) => { ids.push(id); throw new Error('3040: capacity'); } };
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify({ action: 'chat', facts: {}, messages: [{ role: 'user', content: 'x', images: [{ type: 'image/jpeg', data: 'QUJDRA==' }] }] }) });
    await onRequestPost({ request, env: { USAGE_DB: fakeD1(), AI: ai }, data: { account: { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' } } });
    expect(ids.every((id) => id.includes('scout'))).toBe(true);
  });

  it('the coach and categorizing get backup models too', () => {
    expect(modelChain('coach').length).toBeGreaterThan(1);
    expect(modelChain('categorize').length).toBeGreaterThan(1);
    for (const task of ['chat', 'vision', 'coach', 'categorize']) {
      for (const m of modelChain(task)) expect(m.id && m.inPerToken > 0 && m.outPerToken > 0 && m.maxTokens > 0).toBeTruthy();
    }
  });
});

describe('no more endless "Still thinking" (Dec 24 2026)', () => {
  const usage = { prompt_tokens: 100, completion_tokens: 50 };

  it('moves on when a model is stuck writing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const ids = [];
      const ai = { run: (id) => { ids.push(id); return ids.length === 1 ? new Promise(() => {}) : Promise.resolve({ response: GOOD, usage }); } };
      const pending = call({ AI: ai });
      while (!ids.length) await new Promise((r) => { setImmediate(r); });
      await vi.advanceTimersByTimeAsync(CHAT_TRY_MS + 10);
      const r = await pending;
      expect(r.status).toBe(200);
      expect(ids).toEqual(modelChain('chat').slice(0, 2).map((m) => m.id));
    } finally { vi.useRealTimers(); }
  });

  it('a cut-off answer goes straight to a different model', async () => {
    const ids = [];
    const cut = '{"working":"35 < 50, 35 < 198, 35 < 240, 35 <';
    const r = await call({ AI: { run: async (id) => { ids.push(id); return { response: ids.length === 1 ? cut : GOOD, usage }; } } });
    expect(r.status).toBe(200);
    expect(new Set(ids).size).toBe(2);
  });

  it('reads answers in the choices shape, and asks GPT-OSS the way it expects', async () => {
    let input;
    const r = await call({ AI: { run: async (id, i) => { input = i; return { choices: [{ message: { content: GOOD } }], usage }; } } });
    expect(r.body.model).toBe('@cf/openai/gpt-oss-120b');
    expect(r.body.chat.proposals[0].name).toBe('Netflix');
    expect(input.reasoning_effort).toBe('low');
    const { schema } = input.response_format.json_schema;
    expect(schema.properties.working.maxLength).toBeGreaterThan(0);
    expect(JSON.stringify(CLAUDE_CHAT_SCHEMA)).not.toContain('maxLength');
  });
});

describe('assistant: "Done, I added it" with nothing to tap (Dec 25 2026)', () => {
  beforeEach(() => runHaikuChat.mockReset());
  const FALSE_DONE = JSON.stringify({ reply: 'Done! I added Netflix.', proposals: [] });

  it('asks the next model, and shows its answer', async () => {
    const run = vi.fn().mockResolvedValueOnce({ response: FALSE_DONE }).mockResolvedValue({ response: GOOD });
    const r = await call({ AI: { run } });
    expect(run).toHaveBeenCalledTimes(2);
    expect(r.body.chat).toMatchObject({ reply: 'Tap Add to save it.', proposals: [{ name: 'Netflix' }] });
  });

  it('says nothing changed when every model claims it, and counts the question once', async () => {
    const db = fakeD1();
    const r = await call({ USAGE_DB: db, AI: { run: async () => ({ response: FALSE_DONE }) } });
    expect(r.status).toBe(200);
    expect(r.body.chat.reply).toBe(`${UNCHANGED_NOTE}\n\nDone! I added Netflix.`);
    const mine = [...db.rows].filter(([k]) => !k.endsWith('|*'));
    expect(mine.map(([, v]) => v.calls)).toEqual([1]);
  });

  it('still says so when the other models are busy', async () => {
    const run = vi.fn().mockResolvedValueOnce({ response: FALSE_DONE }).mockRejectedValue(new Error('3040: capacity'));
    const r = await call({ AI: { run } });
    expect(r.body.chat.reply.startsWith(UNCHANGED_NOTE)).toBe(true);
  });

  const claims = (user, reply, proposals = []) => claimsUnmadeChange({ reply, proposals }, [{ role: 'user', content: user }]);

  it.each([
    ['Add Netflix 15.49 monthly', 'I’ve added Netflix at $15.49 a month.'],
    ['Add Netflix 15.49 monthly', 'Netflix has been added to your bills.'],
    ['remove spotify', 'All done, Spotify is gone.'],
    ['Can you change my rent to 1500?', 'Your rent is now set to $1,500.'],
    ['I just spent $40 at Target', 'Got it. I logged $40 at Target.'],
    ['yes', 'I went ahead and updated your grocery budget.'],
    ['Delete the duplicate', 'Removed the duplicate, so you won’t see it twice.'],
  ])('a false claim: %s / %s', (user, reply) => expect(claims(user, reply)).toBe(true));

  it.each([
    ['Did you add Netflix?', 'Yes, Netflix has been added to your bills.'],
    ['When did I add the car loan?', 'The car loan has been added since March.'],
    ['Thanks!', 'You’re welcome. Netflix has been added.'],
    ['Add Netflix 15.49 monthly', 'Netflix is already on your list. You added it on Dec 3.'],
    ['Add Netflix 15.49 monthly', 'I’ve already added a card for Netflix above, tap Add to save it.'],
    ['Add my car loan', 'What’s the balance? Nothing has been added yet.'],
    ['Add my car loan', 'Once I’ve added the balance, you can tap Add.'],
    ['Add up my bills', 'I added up your bills: $1,240 a month.'],
    ['Where does most of my money go?', 'I added your rent and food: $2,100.'],
    ['Add my car loan', 'I haven’t added it, because I need the balance first.'],
  ])('fine as it is: %s / %s', (user, reply) => expect(claims(user, reply)).toBe(false));

  it('a reply with something to tap is never a false claim', () => {
    expect(claims('Add Netflix', 'Done! I added Netflix.', [{ kind: 'add_recurring' }])).toBe(false);
  });
});

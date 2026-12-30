import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { serverReady, serverStatus, testServer, switchServerOff, serverUp, forgetServerUp } from '../../../server/aiRoute.js';
import { chatMessages, splitFacts, recentTurns, cleanReply, partialReply, compactFacts, validateChat } from '../../../server/aiPrompts.js';
import { buildAssistantFacts } from '../assistant.js';
import { onRequestPost } from '../../../functions/api/ai.js';
import { onRequest as admin } from '../../../functions/api/admin.js';

const ENV = {
  LOCAL_AI_URL: 'https://old.example.com', LOCAL_AI_CLIENT_ID: 'id', LOCAL_AI_CLIENT_SECRET: 'secret',
  ASSISTANT_PRIMARY: 'local', LOCAL_AI_KEY: 'aosapp_test',
};
const NEW = 'https://agentos-ai.spotterlink.app';
const OWNER = { sessionId: 'session-123', email: 'owner@example.com', role: 'admin' };
const FRIEND = { sessionId: 'session-456', email: 'friend@example.com', role: 'member' };

/** In-memory D1: the ai_server row, usage counters, and people given the assistant. */
function fakeD1({ on = false, allowed = true, cloud = false } = {}) {
  const calls = new Map();
  let row = on ? { active: 1, tested_at: 1, result: null } : null;
  const stmt = (sql, a = []) => ({
    bind: (...b) => stmt(sql, b),
    run() { return this.first(); },
    async first() {
      if (sql.startsWith('INSERT INTO ai_server')) { row = { active: a[0], tested_at: a[1] ?? row?.tested_at, result: a[2] ?? row?.result }; return null; }
      if (sql.includes('FROM ai_server')) return row;
      if (sql.includes('FROM paid_access')) return allowed && (a[1] === 'assistant' || cloud) ? { ok: 1 } : null;
      if (sql.includes('calls < ?3')) {
        const n = calls.get(a[1]) ?? 0;
        if (n >= a[2]) return null;
        calls.set(a[1], n + 1);
        return { calls: n + 1 };
      }
      if (sql.includes('SET calls = calls - 1')) { calls.set(a[1], calls.get(a[1]) - 1); return null; }
      if (sql.includes('RETURNING neurons')) return { neurons: 0 };
      return null;
    },
  });
  return { prepare: (sql) => stmt(sql), batch: (list) => Promise.all(list.map((s) => s.first())), calls };
}

const stream = (reply) => new Response(
  `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ working: '', reply, proposals: [] }) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  { headers: { 'Content-Type': 'text/event-stream' } },
);
const server = (reply) => vi.fn(async (url) => (String(url).endsWith('/v1/warm')
  ? Response.json({ ok: true, model: 'phi4-mini', ms: 15000 }) : stream(reply)));

const realFetch = globalThis.fetch;
let aiRun;
beforeEach(() => { forgetServerUp(); aiRun = vi.fn(async () => ({ response: { reply: 'Cloud answer.', proposals: [] } })); });
afterEach(() => { globalThis.fetch = realFetch; });

async function api(body, { db = fakeD1({ on: true }), env = ENV, account = OWNER } = {}) {
  const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify(body) });
  const res = await onRequestPost({ request, env: { USAGE_DB: db, AI: { run: aiRun }, ...env }, data: { account } });
  return { status: res.status, body: await res.json(), db };
}
const FACTS = { today: '2026-12-25', debt: { total: 540 }, page: 'debt', plan: { step1: 'pay 300', daysToDoBoth: 8, chargeFits: true }, history: { recent: ['2026-12-20 -5.00 Cafe'] } };
const ask = { action: 'chat', facts: FACTS, messages: [{ role: 'user', content: 'Where does most of my money go?' }] };
/** Calls to the server, without the quick "are you up?" before them. */
const asked = () => globalThis.fetch.mock.calls.filter(([u]) => !String(u).endsWith('/v1/models'));
const sent = (i) => { const [url, init] = asked()[i]; return { url, ...init, body: JSON.parse(init.body) }; };

describe('the start of the prompt stays the same between questions', () => {
  it('page and plan travel with the newest message', () => {
    const { rest, now } = splitFacts(FACTS);
    const turns = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }, { role: 'user', content: 'Should I do that?' }];
    const a = chatMessages(rest, turns, now);
    const b = chatMessages(splitFacts({ ...FACTS, page: 'plan', plan: undefined }).rest, turns.slice(0, 1), { page: 'plan' });
    expect(a[0].content).toBe(b[0].content);
    expect(a[0].content).not.toContain('"page"');
    expect(a.filter((m) => m.role === 'system')).toHaveLength(1);
    expect(a.at(-1).content).toMatch(/^<now>Page open: debt\. The app checked the plan .*"step1":"pay 300".*<\/now>\n\nShould I do that\?$/);
    expect(a[1].content).toBe('Hi');
  });
  it.each([
    [{ daysToDoBoth: 8, chargeFits: true }, 'it works in time: there are 8 days'],
    [{ daysToDoBoth: 1, chargeFits: true }, 'there isn’t time'],
    [{ daysToDoBoth: 4, chargeFits: true }, 'it’s tight: there are 4 days'],
    [{ daysToDoBoth: null, chargeFits: null }, 'it works: no due date is known, and the app doesn’t know this card’s limit'],
    [{ daysToDoBoth: 8, chargeFits: false }, 'doesn’t fit on the card'],
    [{ daysToDoBoth: -2, chargeFits: true }, 'already past its due date'],
  ])('says how the plan checked out: %j', (plan, text) => {
    expect(chatMessages({}, [{ role: 'user', content: 'ok?' }], { plan }).at(-1).content).toContain(text);
  });
  it('the summary doesn’t change with the time of day', () => {
    const state = { transactions: [{ id: 'a', type: 'expense', name: 'Cafe', amount: 5, date: '2026-12-20', category: 'Food' }], debts: [{ id: 'd', name: 'Visa', balance: 500, apr: 20, minPayment: 30, dueDay: 1 }], recurringItems: [], savingsGoals: [], settings: {} };
    const at = (h) => JSON.stringify(splitFacts(buildAssistantFacts(state, { today: new Date(2026, 11, 25, h, 7) })).rest);
    expect(at(8)).toBe(at(21));
  });
  it('drops the oldest messages first and always keeps the question', () => {
    const turns = [['user', 'a'], ['assistant', 'b'], ['user', 'c'], ['assistant', 'd'], ['user', 'e']].map(([role, c]) => ({ role, content: c.repeat(100) }));
    expect(recentTurns(turns, 1000)).toHaveLength(5);
    expect(recentTurns(turns, 350).map((t) => t.content[0])).toEqual(['c', 'd', 'e']);
    expect(recentTurns(turns, 10).map((t) => t.content[0])).toEqual(['e']);
  });
  it('the note never shows in an answer', () => {
    expect(cleanReply('<now>{"page":"debt"}</now> You owe $540.')).toBe('You owe $540.');
  });
});

describe('the key alone changes nothing', () => {
  it('needs the key, the Access token and homelab first', () => {
    expect(serverReady(ENV)).toBe(true);
    for (const k of ['LOCAL_AI_KEY', 'LOCAL_AI_CLIENT_ID', 'ASSISTANT_PRIMARY']) expect(serverReady({ ...ENV, [k]: '' })).toBe(false);
  });
  it('questions still go to the old address without the key, and nothing is read ahead', async () => {
    globalThis.fetch = server('Rent.');
    const db = fakeD1();
    await api(ask, { db });
    expect(sent(0).url).toBe('https://old.example.com/v1/chat/completions');
    expect(sent(0).headers.Authorization).toBeUndefined();
    expect((await api({ action: 'warm', facts: FACTS }, { db })).body).toEqual({ warm: false });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('switched on', () => {
  it('reads ahead with the very same system message as the question', async () => {
    globalThis.fetch = server('Rent.');
    const db = fakeD1({ on: true });
    const warm = await api({ action: 'warm', facts: { ...FACTS, page: undefined, plan: undefined } }, { db });
    expect(warm.body.warm).toBe(true);
    await api(ask, { db });
    const [w, q] = [sent(0), sent(1)];
    expect(w.url).toBe(`${NEW}/v1/warm`);
    expect(w.body.messages).toHaveLength(2);
    expect(w.body.messages[1]).toEqual({ role: 'user', content: 'Hello' });
    expect(q.url).toBe(`${NEW}/v1/chat/completions`);
    expect(q.body.messages[0]).toEqual(w.body.messages[0]);
    expect(q.body.model).toBe('auto');
    for (const r of [w, q]) {
      expect(r.headers.Authorization).toBe('Bearer aosapp_test');
      expect(r.headers['CF-Access-Client-Id']).toBe('id');
    }
    expect([...db.calls.values()]).toEqual([1, 1]); // counted apart from questions
    expect(aiRun).not.toHaveBeenCalled();
  });
  it('a failed read-ahead is quiet and never goes to the cloud', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ error: { code: 'busy' } }, { status: 503 }));
    const r = await api({ action: 'warm', facts: FACTS });
    expect(r).toMatchObject({ status: 200, body: { warm: false } });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(aiRun).not.toHaveBeenCalled();
  });
  it('only for people who may use the assistant', async () => {
    globalThis.fetch = server('Rent.');
    const db = fakeD1({ on: true, allowed: false });
    expect((await api({ action: 'warm', facts: FACTS }, { account: FRIEND, db })).status).toBe(403);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
  it('stops after the daily limit', async () => {
    globalThis.fetch = server('Rent.');
    const db = fakeD1({ on: true });
    for (let i = 0; i < 81; i++) await api({ action: 'warm', facts: FACTS }, { db });
    expect(asked()).toHaveLength(80);
  });
  it('when it’s busy a question goes to the cloud, not the old address', async () => {
    globalThis.fetch = vi.fn(async (u) => (String(u).endsWith('/v1/models') ? Response.json({}) : new Response('', { status: 503 })));
    const r = await api(ask);
    expect(r.body.chat.reply).toBe('Cloud answer.');
    expect(asked().map(([u]) => u)).toEqual([`${NEW}/v1/chat/completions`]);
  });
});

describe('the answer shows while it’s being written (Dec 27 2026)', () => {
  /** The server's answer, a few characters at a time. */
  const slowly = (answer, finish = 'stop') => vi.fn(async () => {
    const text = JSON.stringify(answer);
    const parts = text.match(/.{1,12}/gs);
    return new Response(new ReadableStream({
      async start(c) {
        const send = (d) => c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(d)}\n\n`));
        for (const content of parts) { send({ choices: [{ delta: { content } }] }); await new Promise((r) => setTimeout(r, 30)); }
        send({ choices: [{ delta: {}, finish_reason: finish }] });
        c.close();
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  async function pieces(body) {
    const request = new Request('https://x/api/ai', { method: 'POST', body: JSON.stringify({ ...body, stream: true }) });
    const res = await onRequestPost({ request, env: { USAGE_DB: fakeD1({ on: true }), AI: { run: aiRun }, ...ENV }, data: { account: OWNER } });
    expect(res.headers.get('content-type')).toContain('ndjson');
    return (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
  }
  const reply = 'You have $857.45 in all: $477.45 to spend and $380 in savings, so rent is still short.';

  it('sends the reply so far, then the whole answer', async () => {
    globalThis.fetch = slowly({ reply, proposals: [] });
    const lines = await pieces({ ...ask, facts: { ...FACTS, money: { total: 857.45, cashAndChecking: 477.45, savings: 380 } } });
    const parts = lines.slice(0, -1).map((l) => l.partial);
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(reply.startsWith(p)).toBe(true);
    expect(lines.at(-1)).toMatchObject({ status: 200, body: { chat: { reply, proposals: [] } } });
  });
  it('asks for no scratch space, which nobody sees and takes as long as the answer', async () => {
    globalThis.fetch = slowly({ reply, proposals: [] });
    await pieces(ask);
    const { response_format: f, messages, max_tokens: most } = sent(0).body;
    expect(most).toBeLessThanOrEqual(1250); // what's left of the server's memory after the longest prompt
    expect(Object.keys(f.json_schema.schema.properties)).toEqual(['proposals', 'reply']);
    expect(messages[0].content).not.toContain('"working"');
  });
  it('starts over when the server’s answer can’t be used and the cloud answers', async () => {
    globalThis.fetch = slowly({ reply, proposals: [] }, 'length');
    const lines = await pieces(ask);
    expect(lines.at(-2)).toEqual({ partial: '' });
    expect(lines.at(-1).body.chat.reply).toBe('Cloud answer.');
  });
  it('an amount that isn’t in their numbers goes to the next AI, and is left out when none does better', async () => {
    globalThis.fetch = slowly({ reply: 'You owe $99,999 in total.', proposals: [] });
    expect((await pieces(ask)).at(-1).body.chat.reply).toBe('Cloud answer.');
    globalThis.fetch = slowly({ reply: 'Rent is the biggest one. You owe $99,999 in total.', proposals: [] });
    aiRun.mockImplementation(async () => { throw new Error('3040 capacity'); });
    expect((await pieces(ask)).at(-1).body.chat.reply).toBe('Rent is the biggest one.');
  });
  it('a change is checked before anything shows', async () => {
    globalThis.fetch = slowly({ reply: 'Done, I added Hulu for you.', proposals: [] });
    const lines = await pieces({ ...ask, messages: [{ role: 'user', content: 'Add Hulu, $17.99 a month' }] });
    expect(lines).toHaveLength(1);
    expect(lines[0].body.chat.reply).toBe('Cloud answer.');
  });
  it('errors keep their status', async () => {
    const lines = await pieces({ ...ask, messages: [] });
    expect(lines).toEqual([{ status: 400, body: { error: 'bad_messages' } }]);
  });
  it.each([
    ['{"rep', ''],
    ['{"reply":"You ha', 'You ha'],
    ['{"reply": "Line\\nnext \\', 'Line\nnext'],
    ['{"reply":"Say \\"hi\\" \\u20', 'Say "hi"'],
    ['{"reply":"All of it.","proposals":[{"name":"x"', 'All of it.'],
    ['{"proposals":[],"reply":"First', 'First'],
    ['{"working":"the \\"reply\\": \\"no\\"","reply":"Yes', 'Yes'],
  ])('reads half-written JSON: %s', (text, out) => { expect(partialReply(text)).toBe(out); });
});

describe('a server that’s off or stuck is skipped (Dec 27 2026)', () => {
  const stuck = () => vi.fn((_url, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); }));
  it.each([
    ['refuses', () => vi.fn(async () => new Response('', { status: 502 }))],
    ['is out of reach', () => vi.fn(async () => { throw new TypeError('network'); })],
  ])('when it %s, the question goes straight to the cloud and nothing is read ahead', async (_, down) => {
    globalThis.fetch = down();
    expect((await api(ask)).body.chat.reply).toBe('Cloud answer.');
    expect((await api({ action: 'warm', facts: FACTS })).body).toEqual({ warm: false });
    expect(asked()).toHaveLength(0);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1); // remembered for a minute
  });
  it('one that never answers costs 3 seconds, not 25', async () => {
    globalThis.fetch = stuck();
    const started = Date.now();
    expect((await api(ask)).body.chat.reply).toBe('Cloud answer.');
    expect(Date.now() - started).toBeLessThan(4000);
  });
  it('is asked again after a minute, so it’s used once it’s back', async () => {
    let t = 1000;
    const now = () => t;
    expect(await serverUp(ENV, { fetchImpl: async () => new Response('', { status: 502 }), now })).toBe(false);
    const back = async () => Response.json({});
    t += 30_000;
    expect(await serverUp(ENV, { fetchImpl: back, now })).toBe(false);
    t += 31_000;
    expect(await serverUp(ENV, { fetchImpl: back, now })).toBe(true);
    forgetServerUp();
  });
});

describe('the server gets the same facts in fewer words (Dec 27 2026)', () => {
  const facts = {
    today: '2026-12-25', payday: { date: '2027-01-02', amount: 700 }, empty: null, none: [],
    recurring: [{ name: 'Phone', amount: 55, frequency: 'monthly', monthly: 55, next: '2026-12-28' }, { name: 'Pay', amount: 700, frequency: 'weekly', monthly: 3033.33 }],
    history: {
      paydays: [{ date: '2026-12-19', name: 'Paycheck', amount: 700 }],
      payPeriods: [{ from: '2026-12-19', to: '2026-12-25', current: true, in: 700, out: 90.5, net: 609.5, debtPaid: 60, topSpending: 'Food 30' }, { from: '2026-12-12', to: '2026-12-18', in: 650, out: 0, net: 650, debtPaid: 0, topSpending: '' }],
      months: [{ month: 'Dec 2026', soFar: true, in: 1350, out: 90.5, net: 1259.5, debtPaid: 60, entries: 4, topSpending: 'Food 30' }],
      recent: ['2026-12-20 -5.00 Cafe [Food]', '2026-12-20 -25.00 Shell [Transport]', '2025-12-19 +700.00 Paycheck [Salary]'],
    },
  };
  it('dates in words, repeats and blanks gone, a line per day, and every amount still there', () => {
    expect(compactFacts(facts)).toEqual({
      today: '2026-12-25', payday: { date: 'Jan 2 2027', amount: 700 },
      recurring: [{ name: 'Phone', amount: 55, frequency: 'monthly', next: 'Dec 28' }, { name: 'Pay', amount: 700, frequency: 'weekly', monthly: 3033.33 }],
      history: {
        paydays: ['Dec 19: 700 Paycheck'],
        payPeriods: ['Dec 19 to Dec 25 (still running): in 700, out 90.5, left 609.5, paid on debt 60; most on Food 30', 'Dec 12 to Dec 18: in 650, out 0, left 650'],
        months: ['Dec 2026 so far: in 1350, out 90.5, left 1259.5, paid on debt 60; most on Food 30; 4 entries'],
        recent: ['Dec 20: -5.00 Cafe [Food]; -25.00 Shell [Transport]', 'Dec 19 2025: +700.00 Paycheck [Salary]'],
      },
    });
    expect(facts.payday.date).toBe('2027-01-02'); // the original is untouched: the cloud still gets it
  });
  it('a cancelled bill set to $0 becomes an offer to remove it', () => {
    expect(validateChat({ reply: 'Ok.', proposals: [{ kind: 'update_recurring', name: 'Spotify', newAmount: 0, newDate: '2026-12-07' }] }).proposals).toEqual([{ kind: 'delete_recurring', name: 'Spotify' }]);
    expect(validateChat({ reply: 'Ok.', proposals: [{ kind: 'update_recurring', name: 'Phone', newAmount: 65 }] }).proposals).toEqual([{ kind: 'update_recurring', name: 'Phone', newAmount: 65 }]);
  });
  it('copes with a new, empty account', () => {
    expect(compactFacts({ today: '2026-12-25', history: { from: null, entries: 0 } })).toEqual({ today: '2026-12-25', history: { entries: 0 } });
    expect(compactFacts({})).toEqual({});
  });
});

describe('test and switch on', () => {
  it('a right answer switches it on; off switches back', async () => {
    const db = fakeD1();
    const fetchImpl = server('Your Sample Visa balance is $2,417.');
    const r = await testServer(ENV, db, { fetchImpl, now: 5 });
    expect(r).toMatchObject({ ok: true, model: 'phi4-mini' });
    expect(await serverStatus(ENV, db)).toMatchObject({ ready: true, on: true, testedAt: 5, result: { ok: true } });
    await switchServerOff(db);
    expect(await serverStatus(ENV, db)).toMatchObject({ on: false, testedAt: 5 });
  });
  it('a wrong answer, or none, leaves it off and says why', async () => {
    const db = fakeD1();
    expect(await testServer(ENV, db, { fetchImpl: server('It is $75.') })).toMatchObject({ ok: false, error: 'wrong_answer' });
    expect(await testServer(ENV, db, { fetchImpl: async () => new Response('', { status: 503 }) })).toMatchObject({ ok: false, step: 'read', error: 'server_http_503' });
    expect((await serverStatus(ENV, db)).on).toBe(false);
  });
  it('only the owner can run it', async () => {
    const request = new Request('https://x/api/admin', { method: 'POST', body: JSON.stringify({ action: 'ai_server_test' }) });
    expect((await admin({ request, env: { ...ENV, USAGE_DB: fakeD1() }, data: { account: FRIEND } })).status).toBe(403);
  });
  it('the key never reaches the browser', async () => {
    const status = await serverStatus(ENV, fakeD1({ on: true }));
    expect(JSON.stringify(status)).not.toMatch(/aosapp|secret/);
  });
});

describe('without cloud AI, nothing reaches the cloud', () => {
  const down = () => { globalThis.fetch = vi.fn(async () => new Response('no', { status: 502 })); };
  const photo = { action: 'chat', facts: FACTS, messages: [{ role: 'user', content: 'Log this', images: [{ type: 'image/png', data: 'iVBORw0KGgo=' }] }] };

  it('says the server is off instead of falling back', async () => {
    down();
    const res = await api(ask, { account: FRIEND });
    expect(res).toMatchObject({ status: 503, body: { error: 'server_offline' } });
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('refuses photos and category guesses that would need the cloud', async () => {
    down();
    expect((await api(photo, { account: FRIEND })).body).toEqual({ error: 'photos_not_on' });
    expect((await api({ action: 'categorize', items: [{ name: 'Cafe', type: 'expense' }] }, { account: FRIEND })).status).toBe(503);
    expect((await api({ action: 'categorize', items: [{ name: 'Cafe', type: 'expense' }] }, { account: FRIEND, env: {} })).body).toEqual({ error: 'cloud_not_allowed' });
    expect(aiRun).not.toHaveBeenCalled();
  });

  it('keeps the owner’s cloud backup', async () => {
    down();
    const res = await api(ask);
    expect(res.status).toBe(200);
    expect(aiRun).toHaveBeenCalled();
  });
});

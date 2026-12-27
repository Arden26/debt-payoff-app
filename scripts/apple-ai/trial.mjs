/**
 * Asks Apple's model on this Mac made-up questions through the app's own code (src/utils/appleAi.js).
 *   scripts/apple-ai/run.sh [chat|fresh|categories|photo] [only]
 * Prints every answer and whether its check passed. Needs macOS 26+ with Apple Intelligence on.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { answerChat, knownCategories, categoryRequests, checkCategories } from '../../src/utils/appleAi.js';
import { buildAssistantFacts, prepareProposal } from '../../src/utils/assistant.js';
import { movesForAi, planForAi } from '../../src/utils/brain.js';
import { reducer, INITIAL_STATE } from '../../src/context/financeState.js';
import { SCENARIOS, NOW } from '../../e2e/fixtures.js';
import { CHAT, SHOPS } from './questions.mjs';

// The app works "due" and "late" out from today, so today is the made-up data's day.
const Real = Date;
globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return new Real(NOW).getTime(); } };

const [engine, part = 'chat', only = ''] = process.argv.slice(2);
const child = spawn(engine, { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
console.log('Model:', (await lines.next()).value);
const ask = async (r) => { child.stdin.write(`${JSON.stringify(r)}\n`); return JSON.parse((await lines.next()).value); };
const send = ({ instructions, prompt, schema, maxTokens }) => ask({ instructions, prompt, schema, maxTokens });

const state = reducer(INITIAL_STATE, { type: 'HYDRATE', payload: SCENARIOS.full() });
let right = 0; let total = 0; let seconds = 0;
const mark = (ok, name, text, s) => { total += 1; right += ok ? 1 : 0; seconds += s; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} (${s.toFixed(1)}s)\n     ${text.replace(/\n/g, '\n     ')}`); };

if (['chat', 'fresh', 'photo'].includes(part)) {
  for (const t of CHAT.filter((x) => (x.photo ? 'photo' : x.fresh ? 'fresh' : 'chat') === part && x.ask.toLowerCase().includes(only.toLowerCase()))) {
    const messages = [...(t.before ?? []), { role: 'user', content: t.ask }];
    const facts = { ...buildAssistantFacts(state, { today: NOW }), moves: movesForAi(state, { today: NOW }), plan: planForAi(messages.filter((m) => m.role === 'user').map((m) => m.content), state, { today: NOW }) };
    const works = (p) => Boolean(prepareProposal(p, state, { today: NOW }));
    let s = 0;
    const out = await answerChat(async (req) => {
      if (process.env.SHOW) console.log(req.prompt);
      const res = await send(req);
      if (process.env.SHOW || res.error) console.log(res.error ? `     (${res.error}: ${String(res.detail).slice(0, 300)})` : res);
      s += res.seconds;
      return res;
    }, { facts, messages }, { photoText: t.photo ?? '', works });
    const ok = Boolean(out.chat) && t.ok(out.chat);
    mark(ok, t.ask, out.error || `${out.chat.reply}${out.chat.proposals.length ? `\n${JSON.stringify(out.chat.proposals)}` : ''}${out.tries > 1 ? `\n[asked ${out.tries} times]` : ''}`, s);
  }
} else {
  const items = SHOPS.map(([name, , type = 'expense']) => ({ name, type }));
  const known = knownCategories(items);
  const show = (i, name, got, why, s) => { const ok = [SHOPS[i][1]].flat().includes(got); mark(ok, name, `${got ?? why}${ok ? '' : `, expected ${SHOPS[i][1]}`}`, s); };
  for (const [i, c] of Object.entries(known)) show(i, items[i].name, c, '', 0);
  for (const req of categoryRequests(items)) {
    const res = await send(req);
    show(req.batch[0].i, `${req.batch[0].name} (asked)`, res.json && checkCategories(res.json, req)[req.batch[0].i], res.error ?? 'nothing', res.seconds);
  }
}
console.log(`\n${right} of ${total} right, ${(seconds / total).toFixed(1)}s each on average`);
child.stdin.end();

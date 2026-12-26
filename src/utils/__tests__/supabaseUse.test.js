import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { countTraffic, supabaseUse, LIMITS } from '../../../server/supabaseUse.js';
import { saveBackup } from '../../../server/backups.js';
import { loadState } from '../../../server/push.js';

let DatabaseSync;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { sql.prepare(query).run(...args); return { success: true }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())) };
}

(DatabaseSync ? describe : describe.skip)('Supabase free plan', () => {
  it('sizes the data from the newest backup and flags 70% and 90% of the traffic', async () => {
    const db = fakeD1();
    const data = { note: 'x'.repeat(5000) };
    await saveBackup(db, 's1', { note: 'old' }, new Date('2026-12-01T00:00:00Z'));
    await saveBackup(db, 's1', data, new Date('2026-12-02T00:00:00Z'));
    const now = new Date('2026-12-02T12:00:00Z');
    expect(await supabaseUse(db, now)).toEqual({ dbBytes: JSON.stringify(data).length, trafficBytes: 0, level: 'ok' });
    await countTraffic(db, LIMITS.trafficBytes * 0.7, now);
    expect((await supabaseUse(db, now)).level).toBe('warn');
    await countTraffic(db, LIMITS.trafficBytes * 0.2, now);
    expect((await supabaseUse(db, now)).level).toBe('stop');
    expect((await supabaseUse(db, new Date('2027-01-01T00:00:00Z'))).level).toBe('ok');
  });

  it('downloads an account for reminders only when it changed', async () => {
    const env = { USAGE_DB: fakeD1(), SUPABASE_URL: 'https://db.test', SUPABASE_KEY: 'k' };
    let row = { updated_at: 10, data: { settings: { onHand: 1 } } };
    const sent = [];
    const fetchImpl = async (url) => {
      const neq = new URL(url).searchParams.get('updated_at');
      const rows = neq === `neq.${row.updated_at}` ? [] : [row];
      sent.push(rows.length);
      return Response.json(rows);
    };
    const load = (opts) => loadState(env, 's1', fetchImpl, opts);
    expect((await load()).settings.onHand).toBe(1);
    expect((await load()).settings.onHand).toBe(1);
    row = { updated_at: 11, data: { settings: { onHand: 2 } } };
    expect((await load({ stop: true })).settings.onHand).toBe(1);
    expect((await load()).settings.onHand).toBe(2);
    expect(sent).toEqual([1, 0, 1]);
  });
});

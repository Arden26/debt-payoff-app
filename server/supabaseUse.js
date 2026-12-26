/**
 * Staying inside Supabase's free plan: 500 MB of database and 5 GB of traffic a month.
 * The owner is told at 70% of either; at 90% of the traffic, extras (reminders downloading fresh
 * data) stop. Loading and saving money data is never stopped. Backups: server/backups.js.
 */
export const LIMITS = { dbBytes: 500e6, trafficBytes: 5e9 };
export const WARN_AT = 0.7;
export const STOP_AT = 0.9;

const SCHEMA = 'CREATE TABLE IF NOT EXISTS supabase_traffic (month TEXT PRIMARY KEY, bytes INTEGER NOT NULL)';
const month = (now) => now.toISOString().slice(0, 7);

/** Adds what Supabase just sent us (counted before compression, so never too low). Never throws. */
export async function countTraffic(db, bytes, now = new Date()) {
  if (!db) return;
  try {
    await db.prepare(SCHEMA).run();
    await db.prepare('INSERT INTO supabase_traffic (month, bytes) VALUES (?1, ?2) ON CONFLICT (month) DO UPDATE SET bytes = bytes + ?2')
      .bind(month(now), bytes).run();
  } catch { /* the meter must never break loading or saving */ }
}

export async function trafficThisMonth(db, now = new Date()) {
  try {
    const row = await db.prepare('SELECT bytes FROM supabase_traffic WHERE month = ?1').bind(month(now)).first();
    return row?.bytes || 0;
  } catch {
    return 0;
  }
}

/**
 * About how big the money data is: the unzipped size of each account's newest backup, read from
 * the last 4 bytes of the gzip (no unzipping, so next to no CPU).
 */
export async function dataBytes(db) {
  try {
    const { results = [] } = await db.prepare(
      `SELECT substr(data, length(data) - 3) AS tail FROM data_backups b
       WHERE day = (SELECT MAX(day) FROM data_backups c WHERE c.session_id = b.session_id)`,
    ).all();
    return results.reduce((sum, { tail }) => {
      const [a, b, c, d] = new Uint8Array(tail);
      return sum + ((a | (b << 8) | (c << 16) | (d << 24)) >>> 0);
    }, 0);
  } catch {
    return 0; // no backups yet
  }
}

export async function supabaseUse(db, now = new Date()) {
  const use = { dbBytes: await dataBytes(db), trafficBytes: await trafficThisMonth(db, now) };
  const share = Math.max(use.dbBytes / LIMITS.dbBytes, use.trafficBytes / LIMITS.trafficBytes);
  return { ...use, level: share >= STOP_AT ? 'stop' : share >= WARN_AT ? 'warn' : 'ok' };
}

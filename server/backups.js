/**
 * Daily backups of each account's data, kept for 30 days, in the app's D1 database.
 *
 * The first save of each day copies what the cloud held just before it (the previous day's
 * finished data) into a backup, so a bad import, an accidental erase or a device overwriting
 * newer data can always be undone from Settings → Backups. Backups are gzipped JSON.
 */

export const KEEP_DAYS = 30;

export const SCHEMA = `CREATE TABLE IF NOT EXISTS data_backups (
  session_id TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (session_id, day)
)`;

const ready = new WeakSet();
async function ensureSchema(db) {
  if (ready.has(db)) return;
  await db.prepare(SCHEMA).run();
  ready.add(db);
}

export const utcDay = (now = new Date()) => now.toISOString().slice(0, 10);

async function streamBytes(stream) {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gzipJson(value) {
  const text = new TextEncoder().encode(JSON.stringify(value));
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return streamBytes(stream);
}

export async function gunzipJson(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(await streamBytes(stream)));
}

/** True when today's backup is already taken. */
export async function hasBackupToday(db, sessionId, now = new Date()) {
  await ensureSchema(db);
  const row = await db
    .prepare('SELECT 1 AS ok FROM data_backups WHERE session_id = ?1 AND day = ?2')
    .bind(sessionId, utcDay(now))
    .first();
  return Boolean(row);
}

/**
 * Store `data` as a backup, and drop backups older than KEEP_DAYS. The daily backup is keyed by
 * the day; `{ moment: true }` keys it by the minute instead, for a copy taken just before a big
 * change (importing a backup, restoring one, erasing everything).
 */
export async function saveBackup(db, sessionId, data, now = new Date(), { moment = false } = {}) {
  await ensureSchema(db);
  const bytes = await gzipJson(data);
  const day = moment ? now.toISOString().slice(0, 16) : utcDay(now);
  const oldest = utcDay(new Date(now.getTime() - KEEP_DAYS * 86400000));
  await db.batch([
    db.prepare('INSERT INTO data_backups (session_id, day, created_at, size, data) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING')
      .bind(sessionId, day, now.getTime(), bytes.length, bytes),
    db.prepare('DELETE FROM data_backups WHERE session_id = ?1 AND day < ?2').bind(sessionId, oldest),
  ]);
}

/** The account's backups, newest first: [{ day, createdAt, size }]. */
export async function listBackups(db, sessionId) {
  await ensureSchema(db);
  const { results } = await db
    .prepare('SELECT day, created_at, size FROM data_backups WHERE session_id = ?1 ORDER BY day DESC')
    .bind(sessionId)
    .all();
  return (results || []).map((r) => ({ day: r.day, createdAt: r.created_at, size: r.size }));
}

/** One backup's data, or null. */
export async function readBackup(db, sessionId, day) {
  await ensureSchema(db);
  const row = await db
    .prepare('SELECT data FROM data_backups WHERE session_id = ?1 AND day = ?2')
    .bind(sessionId, day)
    .first();
  if (!row) return null;
  const bytes = row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data);
  return gunzipJson(bytes);
}

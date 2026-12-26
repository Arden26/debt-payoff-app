/**
 * The one place that reads and writes an account's money data in Supabase: one JSON row per data
 * space. Used by saving (functions/api/save.js) and by combining accounts (server/accountMerge.js).
 */
import { countTraffic } from './supabaseUse.js';

export const whereSpace = (sessionId) => `session_id=eq.${encodeURIComponent(sessionId)}`;

export function cloudStore(url, key, usage) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const ok = (res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res; };
  return {
    async current(where) {
      const res = ok(await fetch(`${url}/rest/v1/sessions?${where}&select=data`, { headers }));
      const text = await res.text();
      await countTraffic(usage, text.length);
      const rows = JSON.parse(text);
      return Array.isArray(rows) && rows.length ? rows[0] : null;
    },
    async patch(where, row) {
      const res = ok(await fetch(`${url}/rest/v1/sessions?${where}&select=session_id`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(row),
      }));
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) ? rows.length : 0;
    },
    async upsert(row) {
      ok(await fetch(`${url}/rest/v1/sessions`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row),
      }));
    },
  };
}

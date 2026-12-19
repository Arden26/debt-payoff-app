import { CHANGELOG } from '../data/changelog.js';

/* global __APP_VERSION__, __BUILD_ID__ */

/**
 * The app's version and this build's id, stamped in at build time from package.json by
 * vite.config.js (`define`). Never hard-code the version anywhere else.
 * Outside a Vite build (plain Node tests) they fall back to the changelog's latest version.
 */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CHANGELOG[0].version;
export const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : `${APP_VERSION}-dev`;

/** localStorage key: the last version the person saw release notes for. */
export const SEEN_KEY = 'financeos-seen-version';

/**
 * Compares versions numerically per segment; missing segments count as 0.
 * Returns 1 if a > b, -1 if a < b, 0 if equal. '1.10.0' > '1.9.3', '1.0' == '1.0.0'.
 * @param {string} a
 * @param {string} b
 */
export function compareVersions(a, b) {
  const pa = String(a ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export function getSeenVersion() {
  try { return localStorage.getItem(SEEN_KEY); } catch { return null; } // private mode
}

export function setSeenVersion(v = APP_VERSION) {
  try { localStorage.setItem(SEEN_KEY, v); } catch { /* private mode */ }
}

/** Releases newer than `since`, newest first. */
export function releasesSince(since) {
  return CHANGELOG.filter((r) => compareVersions(r.version, since) > 0);
}

/**
 * Before release notes had versions, the last one read was kept in synced settings as an id
 * that starts with its date ('2026-12-18-autofill'). Those people have seen everything up to
 * the newest versioned release from that day or earlier, before versions existed (1.11.1).
 */
const LAST_DATED = '1.11.1';
export function versionFromLegacyId(id) {
  const date = typeof id === 'string' ? id.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const hit = CHANGELOG.find((r) => compareVersions(r.version, LAST_DATED) <= 0 && r.date <= date);
  return hit?.version ?? null;
}

/**
 * What to do on start. Pure, so it's easy to test.
 * - firstRun (a new account that hasn't got going yet): mark the current version seen, show nothing.
 * - otherwise seen = stored, else the legacy id's version, else '1.0.0' (used the app before notes).
 * @returns {{ action: 'mark' } | { action: 'none' } | { action: 'show', since: string }}
 */
export function whatsNewDecision({ current = APP_VERSION, stored, legacyId, firstRun }) {
  if (!stored && !legacyId && firstRun) return { action: 'mark' };
  const seen = stored || versionFromLegacyId(legacyId) || '1.0.0';
  if (compareVersions(current, seen) <= 0) return { action: 'none' };
  return { action: 'show', since: seen };
}

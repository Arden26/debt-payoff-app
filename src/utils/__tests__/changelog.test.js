import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHANGELOG, LATEST, CHANGE_ICONS } from '../../data/changelog.js';
import { compareVersions } from '../../lib/version.js';

const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

describe('release notes (the release rule)', () => {
  it('the newest release has the same version as package.json: bump both together', () => {
    expect(CHANGELOG[0].version).toBe(pkg.version);
    expect(LATEST).toBe(CHANGELOG[0]);
  });

  it('is strictly newest first, compared as numbers (1.10.0 > 1.9.3)', () => {
    for (let i = 1; i < CHANGELOG.length; i += 1) {
      expect(compareVersions(CHANGELOG[i - 1].version, CHANGELOG[i].version), `${CHANGELOG[i - 1].version} before ${CHANGELOG[i].version}`).toBe(1);
      expect(CHANGELOG[i - 1].date >= CHANGELOG[i].date).toBe(true);
    }
  });

  it('follows the writing rules', () => {
    for (const r of CHANGELOG) {
      const at = `release ${r.version}`;
      expect(r.version, at).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.date, at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(new Date(`${r.date}T00:00:00Z`).getTime()), at).toBe(false);
      expect(r.title.trim().length, at).toBeGreaterThan(0);
      expect(r.items.length, `${at} has 1 to 4 items`).toBeGreaterThanOrEqual(1);
      expect(r.items.length, `${at} has 1 to 4 items`).toBeLessThanOrEqual(4);
      for (const item of r.items) {
        expect(CHANGE_ICONS, `${at}: icon "${item.icon}"`).toContain(item.icon);
        expect(item.title.length, `${at}: title "${item.title}" is over 28 characters`).toBeLessThanOrEqual(28);
        expect(item.text.length, `${at}: text "${item.text}" is over 110 characters`).toBeLessThanOrEqual(110);
      }
    }
  });
});

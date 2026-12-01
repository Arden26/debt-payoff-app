import { describe, it, expect } from 'vitest';
import { CHANGELOG, LATEST_RELEASE, unseenReleases } from '../../data/changelog.js';

describe('changelog', () => {
  it('has unique ids, valid dates and newest first', () => {
    expect(new Set(CHANGELOG.map((r) => r.id)).size).toBe(CHANGELOG.length);
    for (const r of CHANGELOG) {
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.items.length).toBeGreaterThan(0);
    }
    const dates = CHANGELOG.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(LATEST_RELEASE).toBe(CHANGELOG[0].id);
  });

  it('lists only the updates newer than the last one seen', () => {
    expect(unseenReleases(LATEST_RELEASE)).toEqual([]);
    expect(unseenReleases(CHANGELOG[2].id).map((r) => r.id)).toEqual([CHANGELOG[0].id, CHANGELOG[1].id]);
    expect(unseenReleases('removed-entry')).toEqual([CHANGELOG[0]]);
    expect(unseenReleases(undefined)).toEqual([]);
  });
});

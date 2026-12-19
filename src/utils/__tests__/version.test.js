import { describe, it, expect } from 'vitest';
import { compareVersions, releasesSince, versionFromLegacyId, whatsNewDecision } from '../../lib/version.js';
import { CHANGELOG } from '../../data/changelog.js';

describe('compareVersions', () => {
  it('compares each part as a number', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBe(1);
    expect(compareVersions('1.0.0', '1.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
    expect(compareVersions('2', '1.99.99')).toBe(1);
  });
});

describe('What’s new on start', () => {
  const latest = CHANGELOG[0].version;

  it('a brand-new account starts up to date', () => {
    expect(whatsNewDecision({ current: latest, stored: null, firstRun: true })).toEqual({ action: 'mark' });
  });

  it('someone who used the app before notes existed sees everything since 1.0.0', () => {
    expect(whatsNewDecision({ current: latest, stored: null, firstRun: false })).toEqual({ action: 'show', since: '1.0.0' });
  });

  it('nothing when already seen, or when the stored version is newer', () => {
    expect(whatsNewDecision({ current: latest, stored: latest, firstRun: false })).toEqual({ action: 'none' });
    expect(whatsNewDecision({ current: '1.2.0', stored: '1.10.0', firstRun: false })).toEqual({ action: 'none' });
  });

  it('shows releases since the one last seen', () => {
    expect(whatsNewDecision({ current: '1.12.0', stored: '1.9.0', firstRun: false })).toEqual({ action: 'show', since: '1.9.0' });
    expect(releasesSince('1.9.0').map((r) => r.version)).toEqual(CHANGELOG.filter((r) => compareVersions(r.version, '1.9.0') > 0).map((r) => r.version));
    expect(releasesSince(latest)).toEqual([]);
  });

  it('turns the old synced "last seen" id into a version', () => {
    expect(versionFromLegacyId('2026-12-19-sheets-stay-put')).toBe('1.11.1');
    expect(versionFromLegacyId('2026-12-12-bank-sync')).toBe('1.9.0');
    expect(versionFromLegacyId('2026-12-04-aura')).toBe('1.4.0');
    expect(versionFromLegacyId('nonsense')).toBe(null);
    expect(whatsNewDecision({ current: '1.12.0', stored: null, legacyId: '2026-12-19-sheets-stay-put', firstRun: true })).toEqual({ action: 'show', since: '1.11.1' });
  });
});

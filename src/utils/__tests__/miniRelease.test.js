import { describe, it, expect } from 'vitest';
import { workersToDeploy, docsOnly, nextStep, isLive, shortNote } from '../../../scripts/mini/lib.mjs';

describe('Mac mini release job helpers', () => {
  it('deploys the connector only when its code or the app code it bundles changed', () => {
    expect(workersToDeploy(['src/pages/Today.jsx'])).toEqual({ mcp: false, reminders: false });
    expect(workersToDeploy(['src/utils/freedom.js'])).toEqual({ mcp: true, reminders: false });
    expect(workersToDeploy(['workers/reminders/index.js'])).toEqual({ mcp: false, reminders: true });
    expect(workersToDeploy([], { all: true })).toEqual({ mcp: true, reminders: true });
  });

  it('skips commits that only touch docs', () => {
    expect(docsOnly(['docs/RELEASES.md', 'README.md'])).toBe(true);
    expect(docsOnly(['docs/RELEASES.md', 'src/App.jsx'])).toBe(false);
    expect(docsOnly([])).toBe(false);
  });

  it('never retries a commit that failed or was released, but releases a new one', () => {
    expect(nextStep({ released: 'a' }, 'a')).toBe('wait');
    expect(nextStep({ released: 'a', failed: 'b' }, 'b')).toBe('wait');
    expect(nextStep({ released: 'a', failed: 'b' }, 'c')).toBe('release');
    expect(nextStep({}, 'a')).toBe('release');
    expect(nextStep({}, '')).toBe('wait');
  });

  it('calls a release live only when the site serves the new build', () => {
    expect(isLive({ build: 'x1' }, { build: 'x1' })).toBe(true);
    expect(isLive({ build: 'x0' }, { build: 'x1' })).toBe(false);
    expect(isLive(null, { build: 'x1' })).toBe(false);
  });

  it('keeps notes on one short line', () => {
    expect(shortNote('a\n  b')).toBe('a b');
    expect(shortNote('x'.repeat(300))).toHaveLength(200);
  });
});

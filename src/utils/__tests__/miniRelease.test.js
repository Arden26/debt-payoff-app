import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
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

describe('the release script on its own', () => {
  it('starts with only the two files the installed runner copies', () => {
    const script = readFileSync('scripts/mini/release.mjs', 'utf8');
    const needs = [...script.matchAll(/^import .* from '(.+)';$/gm)].map((m) => m[1]).filter((m) => !m.startsWith('node:'));
    expect(needs).toEqual(['./lib.mjs']);
  });
});

describe('the tester on the mini', () => {
  it('runs for a new release and once a day, and waits while the mini is busy', async () => {
    const { due, busy, DAY } = await import('../../../scripts/mini/tester.mjs');
    expect(due({}, 'a', 1000)).toBe(true);
    expect(due({ testedSha: 'a', testedAt: 1000 }, 'a', 2000)).toBe(false);
    expect(due({ testedSha: 'a', testedAt: 1000 }, 'a', 1001 + DAY)).toBe(true);
    expect(due({ testedSha: 'a', testedAt: 1000 }, 'b', 2000)).toBe(true);
    expect(busy(9, 10)).toBe(true);
    expect(busy(2, 10)).toBe(false);
  });
});

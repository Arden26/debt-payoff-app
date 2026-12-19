import { describe, it, expect, vi, beforeEach } from 'vitest';
import { allowReport, crashMessage, crashSignature, pageFromHash, MAX_PER_DAY } from '../crashReport.js';

const memStore = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

describe('crash reports', () => {
  it('turns the route into a page id the server accepts', () => {
    expect(pageFromHash('#/plan')).toBe('plan');
    expect(pageFromHash('#/debt/abc?x=1')).toBe('debt');
    expect(pageFromHash('')).toBe('dashboard');
    expect(pageFromHash('#/check-in')).toBe('checkin');
  });

  it('writes an [auto] report with the error, page and version, under the server limit', () => {
    const err = new TypeError("Cannot read properties of undefined (reading 'onHand')");
    err.stack = `TypeError: x\n    at ForecastCard (https://financeos.app/assets/index-abc.js:1:200)\n${'    at y (z.js:1:1)\n'.repeat(200)}`;
    const msg = crashMessage({ error: err, where: 'page', page: 'dashboard', componentStack: '\n    at ForecastCard\n    at Today', style: 'aura' });
    expect(msg.startsWith('[auto] Screen crashed (page) on dashboard: TypeError: Cannot read properties')).toBe(true);
    expect(msg).toMatch(/App \d+\.\d+\.\d+, aura style\./);
    expect(msg).toContain('Inside: at ForecastCard < at Today.');
    expect(msg).not.toContain('https://');
    expect(msg.length).toBeLessThanOrEqual(1900);
  });

  it('copes with things thrown that are not Errors', () => {
    expect(crashMessage({ error: 'boom', where: 'promise', page: 'plan' })).toContain('Error: boom.');
    expect(crashMessage({ error: undefined, where: 'uncaught', page: 'plan' })).toContain('(no message)');
  });

  it('sends the same crash once a day, and at most a few a day', () => {
    const store = memStore();
    const t = Date.UTC(2026, 11, 19);
    const a = crashSignature(new Error('row 12 missing'), 'page:debt');
    expect(crashSignature(new Error('row 13 missing'), 'page:debt')).toBe(a); // numbers don't split it
    expect(allowReport(a, t, store)).toBe(true);
    expect(allowReport(a, t + 1000, store)).toBe(false);
    for (let i = 1; i < MAX_PER_DAY; i++) expect(allowReport(`other${i}`, t + i, store)).toBe(true);
    expect(allowReport('one-more', t + 10, store)).toBe(false);
    expect(allowReport(a, t + 25 * 3600 * 1000, store)).toBe(true); // next day it may go again
  });

  it('stays quiet when storage is not available', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    expect(allowReport('x', Date.now(), broken)).toBe(false);
  });
});

describe('PageBoundary', () => {
  beforeEach(() => vi.resetModules());
  it('reports what it caught, page or whole app', async () => {
    const reportCrash = vi.fn();
    vi.doMock('../crashReport.js', () => ({ reportCrash }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { PageBoundary } = await import('../../components/ux/PageBoundary.jsx');
    const err = new Error('boom');
    new PageBoundary({}).componentDidCatch(err, { componentStack: '\n at Plan' });
    new PageBoundary({ root: true }).componentDidCatch(err, {});
    expect(reportCrash).toHaveBeenNthCalledWith(1, err, { where: 'page', componentStack: '\n at Plan' });
    expect(reportCrash).toHaveBeenNthCalledWith(2, err, { where: 'app', componentStack: undefined });
  });
});

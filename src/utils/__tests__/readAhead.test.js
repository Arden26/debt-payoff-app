import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readAhead, readingAhead, forgetReadAhead, FORGETS_MS, RETRY_AFTER_MS } from '../../lib/readAhead.js';

let answer;
const settle = async () => { while (readingAhead()) await readingAhead(); };
beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
  vi.useFakeTimers({ toFake: ['Date'] });
  forgetReadAhead();
  answer = async () => Response.json({ warm: true });
  vi.stubGlobal('fetch', vi.fn((...a) => answer(...a)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const bodies = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body).facts.n);

describe('reading ahead', () => {
  it('sends once for the same numbers, again after a change or once the server forgets', async () => {
    readAhead({ n: 1 }); await settle();
    readAhead({ n: 1 }); await settle();
    readAhead({ n: 2 }); await settle();
    expect(bodies()).toEqual([1, 2]);
    vi.setSystemTime(Date.now() + FORGETS_MS + 1);
    readAhead({ n: 2 }); await settle();
    expect(bodies()).toEqual([1, 2, 2]);
  });
  it('one at a time, and only the newest change after it', async () => {
    readAhead({ n: 1 }); readAhead({ n: 2 }); readAhead({ n: 3 });
    expect(readingAhead()).toBeInstanceOf(Promise);
    await settle();
    expect(bodies()).toEqual([1, 3]);
    expect(readingAhead()).toBeNull();
  });
  it('a failure is quiet and isn’t retried straight away', async () => {
    answer = async () => { throw new Error('offline'); };
    readAhead({ n: 1 }); await settle();
    readAhead({ n: 1 }); await settle();
    expect(bodies()).toEqual([1]);
    vi.setSystemTime(Date.now() + RETRY_AFTER_MS + 1);
    readAhead({ n: 1 }); await settle();
    expect(bodies()).toEqual([1, 1]);
  });
});

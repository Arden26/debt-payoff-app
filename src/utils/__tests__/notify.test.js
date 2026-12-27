import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { notify, dismissNotice, currentNotices, subscribeNotices, defaultDuration, resetNotices, MAX_NOTICES } from '../../lib/notify.js';

beforeEach(() => { vi.useFakeTimers(); resetNotices(); });
afterEach(() => { resetNotices(); vi.useRealTimers(); });

describe('notify', () => {
  it('the same id updates in place with a new stamp instead of stacking', () => {
    notify({ id: 'saved', title: 'Saved' });
    const first = currentNotices()[0];
    notify({ id: 'saved', title: 'Saved again' });
    expect(currentNotices()).toHaveLength(1);
    expect(currentNotices()[0].title).toBe('Saved again');
    expect(currentNotices()[0].stamp).toBeGreaterThan(first.stamp);
  });

  it('the same id restarts its timer', () => {
    notify({ id: 'saved', title: 'Saved' }); // 2200 ms
    vi.advanceTimersByTime(2000);
    notify({ id: 'saved', title: 'Saved' });
    vi.advanceTimersByTime(2000);
    expect(currentNotices()).toHaveLength(1);
    vi.advanceTimersByTime(300);
    expect(currentNotices()).toHaveLength(0);
  });

  it('never shows more than the max; the dropped one’s onClose runs once', () => {
    const closed = vi.fn();
    notify({ id: 'a', title: 'A', onClose: closed });
    notify({ id: 'b', title: 'B' });
    notify({ id: 'c', title: 'C' });
    expect(currentNotices().map((n) => n.id)).toEqual(['b', 'c']);
    expect(currentNotices().length).toBeLessThanOrEqual(MAX_NOTICES);
    expect(closed).toHaveBeenCalledTimes(1);
    dismissNotice('a');
    vi.runAllTimers();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('one without a countdown waits for the person: the others make room first', () => {
    const closed = vi.fn();
    notify({ id: 'stay', title: 'Stay', duration: 0, onClose: closed });
    for (let i = 0; i < MAX_NOTICES + 1; i += 1) notify({ id: `t${i}`, title: 'Timed', duration: 5000 });
    expect(currentNotices().map((n) => n.id)).toEqual(['stay', `t${MAX_NOTICES}`]);
    expect(closed).not.toHaveBeenCalled();
    dismissNotice('stay');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('onClose runs exactly once, even when dismissed twice or after it timed out', () => {
    const closed = vi.fn();
    const id = notify({ title: 'Hi', onClose: closed });
    dismissNotice(id);
    dismissNotice(id);
    expect(closed).toHaveBeenCalledTimes(1);

    const timedOut = vi.fn();
    const id2 = notify({ title: 'Bye', onClose: timedOut });
    vi.runAllTimers();
    dismissNotice(id2);
    expect(timedOut).toHaveBeenCalledTimes(1);
  });

  it('stays longer when there’s something to press or read; 0 stays until dismissed', () => {
    const plain = defaultDuration({ title: 'Saved' });
    expect(defaultDuration({ title: 'x', text: 'more to read' })).toBeGreaterThan(plain);
    expect(defaultDuration({ title: 'x', tone: 'error' })).toBeGreaterThan(plain);
    expect(defaultDuration({ title: 'x', action: { label: 'Undo', onClick() {} } })).toBeGreaterThan(defaultDuration({ title: 'x', text: 'y' }));
    expect([plain, defaultDuration({ title: 'x', text: 'y' }), defaultDuration({ title: 'x', action: { label: 'U', onClick() {} } })]).toEqual([2200, 4500, 5000]);

    notify({ id: 'stay', title: 'Stays', duration: 0 });
    vi.advanceTimersByTime(60_000);
    expect(currentNotices()).toHaveLength(1);
  });

  it('tells subscribers and returns the id', () => {
    const seen = [];
    const stop = subscribeNotices((list) => seen.push(list.length));
    expect(notify({ id: 'x', title: 'X' })).toBe('x');
    expect(typeof notify({ title: 'Y' })).toBe('string');
    stop();
    notify({ title: 'Z' });
    expect(seen).toEqual([1, 2]);
  });
});

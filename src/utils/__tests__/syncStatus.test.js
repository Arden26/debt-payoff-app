import { describe, it, expect } from 'vitest';
import { failureStatus, syncMessage, RETRY_STATUSES } from '../syncStatus.js';

describe('failureStatus', () => {
  it('says offline only when the browser has no connection', () => {
    expect(failureStatus({ online: false })).toBe('offline');
  });
  it('calls any failure while online a server error', () => {
    expect(failureStatus({ online: true })).toBe('server_error');
  });
  it('retries both kinds of failure', () => {
    expect(RETRY_STATUSES).toEqual(expect.arrayContaining(['offline', 'server_error']));
  });
});

describe('syncMessage', () => {
  it('never says Offline for a server error', () => {
    const msg = syncMessage('server_error', 'connected');
    expect(msg).not.toMatch(/offline/i);
    expect(msg).toMatch(/server/i);
    expect(msg).toMatch(/kept on this device/);
  });
  it('keeps the Offline message for real network loss', () => {
    expect(syncMessage('offline', 'connected')).toMatch(/^Offline\./);
  });
  it('says nothing when the status is unchanged', () => {
    expect(syncMessage('server_error', 'server_error')).toBeNull();
  });
  it('says the right thing on recovery', () => {
    expect(syncMessage('connected', 'offline')).toBe('Back online and saved.');
    expect(syncMessage('connected', 'server_error')).not.toMatch(/online/i);
    expect(syncMessage('connected', 'connecting')).toBeNull();
  });
});

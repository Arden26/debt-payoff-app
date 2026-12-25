import { describe, it, expect } from 'vitest';
import { cleanPayLink, payLinkFor } from '../payLink.js';

describe('cleanPayLink', () => {
  it('adds https and keeps web addresses', () => {
    expect(cleanPayLink(' chase.com/pay ')).toBe('https://chase.com/pay');
    expect(cleanPayLink('http://example.com/a?b=1')).toBe('http://example.com/a?b=1');
  });
  it('refuses anything that is not a website', () => {
    for (const bad of ['', 'chase', 'my bank site', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.com', 'https://bank.com@evil.com', undefined]) {
      expect(cleanPayLink(bad)).toBe('');
    }
  });
});

describe('payLinkFor', () => {
  const state = {
    recurringItems: [{ id: 'r1', isActive: true, debtId: 'd1' }, { id: 'r2', isActive: true, payLink: 'rent.com' }],
    debts: [{ id: 'd1', payLink: 'card.com' }, { id: 'd2', fromRecurringId: 'r2' }],
  };
  it('shares one link between a bill and the debt it pays or its missed payments', () => {
    expect(payLinkFor(state, { recurringId: 'r1' })).toBe('https://card.com/');
    expect(payLinkFor(state, { debtId: 'd2' })).toBe('https://rent.com/');
    expect(payLinkFor(state, { recurringId: 'nope' })).toBe('');
  });
});

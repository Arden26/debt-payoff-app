import { describe, it, expect } from 'vitest';
import { BREAKDOWNS, SPLIT_CATEGORIES, parseAmount, splitAmount } from '../splitCalc.js';

const byId = (id) => BREAKDOWNS.find((b) => b.id === id).shares;
const amounts = (parts) => Object.fromEntries(parts.map((p) => [p.id, p.amount]));

describe('split calculator', () => {
  it('every breakdown adds up to 100%', () => {
    for (const b of BREAKDOWNS) {
      expect(SPLIT_CATEGORIES.reduce((s, c) => s + (b.shares[c.id] ?? 0), 0)).toBe(100);
    }
  });

  it('splits by each breakdown', () => {
    expect(amounts(splitAmount(1000, byId('ideal')))).toEqual({ bills: 500, savings: 150, shopping: 100, everyday: 150, debt: 100 });
    expect(amounts(splitAmount(1000, byId('conservative')))).toEqual({ bills: 600, savings: 150, shopping: 100, everyday: 150, debt: 0 });
    expect(amounts(splitAmount(1000, byId('reconstruction')))).toEqual({ bills: 500, savings: 200, shopping: 50, everyday: 100, debt: 150 });
    expect(amounts(splitAmount(1000, byId('emergency')))).toEqual({ bills: 800, savings: 0, shopping: 0, everyday: 200, debt: 0 });
  });

  it('parts always add back up to the amount, to the cent', () => {
    for (const amount of [0.01, 0.07, 1, 33.33, 99.99, 1234.57, 2187.43]) {
      for (const b of BREAKDOWNS) {
        const parts = splitAmount(amount, b.shares);
        const total = parts.reduce((s, p) => s + Math.round(p.amount * 100), 0);
        expect(total).toBe(Math.round(amount * 100));
      }
    }
  });

  it('never gives money to a 0% category', () => {
    const e = amounts(splitAmount(0.07, byId('emergency')));
    expect([e.savings, e.shopping, e.debt]).toEqual([0, 0, 0]);
  });

  it('reads typed amounts', () => {
    expect(parseAmount('$1,250.50')).toBe(1250.5);
    expect(parseAmount(' 800 ')).toBe(800);
    expect(parseAmount('')).toBe(0);
    expect(parseAmount('abc')).toBe(0);
    expect(parseAmount('-5')).toBe(0);
  });
});

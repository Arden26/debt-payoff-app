import { describe, it, expect } from 'vitest';
import { BREAKDOWNS, SPLIT_CATEGORIES, parseAmount, resolveSplitView, splitAmount, chosenPlanId, choosePlan } from '../splitCalc.js';

const byId = (id) => BREAKDOWNS.find((b) => b.id === id).shares;
const amounts = ({ parts }) => Object.fromEntries(parts.map((p) => [p.id, p.amount]));
const cents = (n) => Math.round(n * 100);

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

  it('gives each category a multiple of $5 and keeps what is left under $5', () => {
    const r = splitAmount(1234.57, byId('ideal'));
    expect(amounts(r)).toEqual({ bills: 615, savings: 185, shopping: 125, everyday: 185, debt: 120 });
    expect(r.leftover).toBe(4.57);
  });

  it('never hands out more than the amount, and the parts plus leftover add back up', () => {
    for (const amount of [0, 0.01, 4.99, 5, 7, 33.33, 99.99, 1234.57, 2187.43]) {
      for (const b of BREAKDOWNS) {
        const r = splitAmount(amount, b.shares);
        const given = r.parts.reduce((s, p) => s + cents(p.amount), 0);
        for (const p of r.parts) expect(cents(p.amount) % 500).toBe(0);
        expect(r.leftover).toBeGreaterThanOrEqual(0);
        expect(r.leftover).toBeLessThan(5);
        expect(given + cents(r.leftover)).toBe(cents(amount));
      }
    }
  });

  it('can split to the cent with a smaller step', () => {
    const r = splitAmount(1234.57, byId('ideal'), 0.01);
    expect(r.leftover).toBe(0);
    expect(r.parts.reduce((s, p) => s + cents(p.amount), 0)).toBe(123457);
  });

  it('never gives money to a 0% category', () => {
    const e = amounts(splitAmount(9.99, byId('emergency')));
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

describe('split calculator view setting', () => {
  const ids = (v) => v.plans.map((b) => b.id);

  it('shows every plan by default and for unknown values', () => {
    expect(ids(resolveSplitView(undefined, 'ideal'))).toEqual(BREAKDOWNS.map((b) => b.id));
    expect(resolveSplitView({ splitView: 'nonsense' }, 'ideal').mode).toBe('all');
  });

  it('follows the current recommendation in suggested mode', () => {
    expect(ids(resolveSplitView({ splitView: 'suggested' }, 'reconstruction'))).toEqual(['reconstruction']);
    expect(ids(resolveSplitView({ splitView: 'suggested' }, 'emergency'))).toEqual(['emergency']);
  });

  it('falls back to all plans when there is no recommendation yet', () => {
    const v = resolveSplitView({ splitView: 'suggested' }, undefined);
    expect(v.fallback).toBe(true);
    expect(v.plans).toHaveLength(BREAKDOWNS.length);
  });

  it('shows the picked plan, defaulting to Ideal', () => {
    expect(ids(resolveSplitView({ splitView: 'pick', splitPlan: 'conservative' }, 'ideal'))).toEqual(['conservative']);
    expect(ids(resolveSplitView({ splitView: 'pick', splitPlan: 'gone' }, 'emergency'))).toEqual(['ideal']);
    expect(ids(resolveSplitView({ splitView: 'pick' }, 'emergency'))).toEqual(['ideal']);
  });
});

describe('your plan', () => {
  it('follows the suggestion unless you picked one', () => {
    expect(chosenPlanId({}, 'conservative')).toBe('conservative');
    expect(chosenPlanId({ planChoice: 'suggested', splitView: 'pick', splitPlan: 'ideal' }, 'conservative')).toBe('conservative');
    expect(chosenPlanId({ planChoice: 'reconstruction' }, 'conservative')).toBe('reconstruction');
    // Picked on the split calculator before "your plan" existed.
    expect(chosenPlanId({ splitView: 'pick', splitPlan: 'emergency' }, 'ideal')).toBe('emergency');
    expect(chosenPlanId({}, undefined)).toBeUndefined();
  });

  it('choosing a plan keeps the split calculator in step, unless it shows all plans', () => {
    expect(choosePlan({ splitView: 'suggested' }, 'ideal', 'conservative')).toEqual({ planChoice: 'ideal', splitPlan: 'ideal', splitView: 'pick' });
    expect(choosePlan({ splitView: 'pick' }, 'conservative', 'conservative')).toEqual({ planChoice: 'suggested', splitView: 'suggested' });
    expect(choosePlan({ splitView: 'all' }, 'ideal', 'conservative')).toEqual({ planChoice: 'ideal', splitPlan: 'ideal' });
  });

  it('shows your chosen plan under Pick one', () => {
    expect(resolveSplitView({ splitView: 'pick', planChoice: 'emergency', splitPlan: 'ideal' }).pickedId).toBe('emergency');
  });
});

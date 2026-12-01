import { describe, it, expect } from 'vitest';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  DEFAULT_BUDGET_CATEGORIES,
  getCategoryConfig,
} from '../categoryConfig.js';

describe('categoryConfig', () => {
  it('categories have unique names, an icon and a hex color', () => {
    for (const list of [EXPENSE_CATEGORIES, INCOME_CATEGORIES]) {
      expect(new Set(list.map((c) => c.name)).size).toBe(list.length);
      for (const c of list) {
        expect(c.icon).toBeTruthy();
        expect(c.color).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('getCategoryConfig looks up by type', () => {
    expect(getCategoryConfig('Housing').icon).toBe('🏠');
    expect(getCategoryConfig('Salary', 'income').name).toBe('Salary');
    // "Other" exists in both lists with different icons
    expect(getCategoryConfig('Other', 'income').icon).toBe('💰');
    expect(getCategoryConfig('Other').icon).toBe('📦');
  });

  it('getCategoryConfig falls back for unknown names or wrong type', () => {
    expect(getCategoryConfig('Nope')).toEqual({ name: 'Nope', icon: '📦', color: '#948A7C' });
    expect(getCategoryConfig('Salary').name).toBe('Salary'); // falls back, keeps name
    expect(getCategoryConfig('Salary').icon).toBe('📦');
  });

  it('DEFAULT_BUDGET_CATEGORIES mirrors expense categories with zero limits', () => {
    expect(DEFAULT_BUDGET_CATEGORIES).toHaveLength(EXPENSE_CATEGORIES.length);
    expect(DEFAULT_BUDGET_CATEGORIES.every((c) => c.limit === 0)).toBe(true);
    expect(EXPENSE_CATEGORIES.every((c) => !('limit' in c))).toBe(true);
  });
});

export const EXPENSE_CATEGORIES = [
  { name: 'Housing',       icon: '🏠', color: '#7D9468' },
  { name: 'Food',          icon: '🍔', color: '#E0995F' },
  { name: 'Transport',     icon: '🚗', color: '#7F97AE' },
  { name: 'Entertainment', icon: '🎬', color: '#C98BA0' },
  { name: 'Healthcare',    icon: '💊', color: '#6FA88A' },
  { name: 'Shopping',      icon: '🛍️', color: '#B89B72' },
  { name: 'Utilities',     icon: '⚡', color: '#6E9EA8' },
  { name: 'Personal',      icon: '💆', color: '#A88BB0' },
  { name: 'Education',     icon: '📚', color: '#A3976A' },
  { name: 'Subscriptions', icon: '🔄', color: '#94A35C' },
  { name: 'Debt Payment',  icon: '💳', color: '#9A7AB8' },
  { name: 'Savings',       icon: '🏦', color: '#5E9C8F' },
  { name: 'Other',         icon: '📦', color: '#948A7C' },
];

export const INCOME_CATEGORIES = [
  { name: 'Salary',     icon: '💼', color: '#6FA88A' },
  { name: 'Freelance',  icon: '💻', color: '#7D9468' },
  { name: 'Investment', icon: '📈', color: '#A88BB0' },
  { name: 'Gift',       icon: '🎁', color: '#C98BA0' },
  { name: 'Refund',     icon: '↩️',  color: '#B89B72' },
  { name: 'Other',      icon: '💰', color: '#948A7C' },
];

export const SAVINGS_ICONS = ['🏠', '🚗', '✈️', '💍', '🎓', '🏖️', '💻', '🐣', '🏦', '🎯', '💪', '🌟'];
export const SAVINGS_COLORS = ['#3b82f6','#10b981','#f59e0b','#ef4444','#8b5cf6','#ec4899','#06b6d4','#f97316'];

export const RECURRING_TYPES = [
  { value: 'subscription', label: 'Subscription', icon: '🔄', color: '#A88BB0' },
  { value: 'bill',         label: 'Bill',          icon: '📄', color: '#C7735A' },
  { value: 'income',       label: 'Income',        icon: '💰', color: '#6FA88A' },
];

export function getCategoryConfig(name, type = 'expense') {
  const list = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  return list.find((c) => c.name === name) ?? { name, icon: '📦', color: '#948A7C' };
}

export const DEFAULT_BUDGET_CATEGORIES = EXPENSE_CATEGORIES.map((c) => ({
  ...c,
  limit: 0,
}));

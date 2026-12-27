/**
 * Is this charge money that's owed (a loan, a card, a buy-now-pay-later plan) rather than something
 * you can cancel? The old AI coach told someone to "cancel Klarna to save $222 a month" (Dec 2026).
 */
import { billDebtIds } from './billDebts.js';

const OWED = /\b(klarna|affirm|afterpay|zip ?pay|sezzle|splitit|loans?|lending|mortgage|financ(e|ing)|credit card|installments?|student|tuition|collections?|payment plan)\b|\b\d+(\.\d+)?\s*x\s*\d+\b/i;
const COMMON = new Set(['card', 'loan', 'the', 'my', 'bank', 'credit', 'debt', 'payment', 'plan', 'car', 'one', 'google', 'apple', 'amazon']);
const words = (name) => String(name || '').toLowerCase().match(/[a-z]{3,}/g) || [];

export function isOwed(item, debts = []) {
  if (!item) return false;
  if (item.debtId || billDebtIds(item).length || item.category === 'Debt Payment') return true;
  if (OWED.test(item.name || '')) return true;
  const mine = words(item.name).filter((w) => !COMMON.has(w));
  return debts.some((d) => {
    const full = String(d.name || '').trim().toLowerCase();
    if (full && full === String(item.name || '').trim().toLowerCase()) return true;
    return words(d.name).some((w) => !COMMON.has(w) && mine.includes(w));
  });
}

/**
 * Apple Pay taps (server/walletTaps.js) → the app's own transactions. Pure, no network.
 *
 * A tap becomes a normal expense with { source: 'wallet', walletTapId, card }. The same purchase
 * arrives again later from bank sync, so it must only count once:
 *  - bank sync first, tap later: the tap is matched to that bank line and only marks it
 *    (walletTapId), adding nothing;
 *  - tap first, bank later (the usual case): applyBankSync's manual match finds the tap and gives
 *    it the bank's id and final amount (a tip added later included), see sameWalletPurchase.
 * Adding the same tap twice (two devices, a retry) changes nothing: it's keyed by walletTapId.
 */
import { toISODate } from './formatters.js';
import { buildMerchantMemory, normalizeMerchant, recallCategory } from './insights.js';
import { keywordCategory } from './categorySuggest.js';

const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

// A restaurant or taxi can add a tip after the tap, so the bank's amount may be higher.
export const TIP_ALLOWANCE = 0.3;

const merchantWords = (s) => new Set(normalizeMerchant(s).split(' ').filter((w) => w.length > 2));

/** Do the two names share a word ("BLUE BOTTLE COFFEE #12" and "Blue Bottle")? */
export function sameMerchant(a, b) {
  const wa = merchantWords(a);
  if (!wa.size) return false;
  for (const w of merchantWords(b)) if (wa.has(w)) return true;
  return false;
}

/**
 * Is this logged tap the same purchase as a bank transaction? Same day ±3, an expense, and the
 * same amount, or a higher one (up to 30% for a tip) at the same merchant.
 */
export function sameWalletPurchase(tap, bank) {
  if (tap.type !== 'expense' || bank.type !== 'expense' || dayDiff(tap.date, bank.date) > 3) return false;
  const a = Number(tap.amount) || 0;
  const b = Number(bank.amount) || 0;
  if (Math.abs(a - b) < 0.005) return true;
  return b > a && b <= a * (1 + TIP_ALLOWANCE) + 0.005 && sameMerchant(tap.name, bank.name);
}

function categoryFor(name, memory) {
  return recallCategory(memory, name, 'expense') || keywordCategory(name, 'expense')?.category || 'Other';
}

/**
 * Add taps to the data. Returns { state, added, matched, ids }: `ids` are every tap now in the
 * data (to claim on the server), `added` how many became new expenses.
 */
export function applyWalletTaps(state, taps, newId) {
  const list = (Array.isArray(taps) ? taps : []).filter((t) => t && typeof t.id === 'string' && Number(t.amount) > 0);
  if (!list.length) return { state, added: 0, matched: 0, ids: [] };
  const deleted = state.deletedTransactions || [];
  const known = new Set([...state.transactions, ...deleted].map((t) => t.walletTapId).filter(Boolean));
  const memory = buildMerchantMemory(state.transactions.filter((t) => t.source !== 'bank' || t.categoryEdited || t.categoryConfirmed));

  let transactions = [...state.transactions];
  const fresh = [];
  const ids = [];
  let matched = 0;
  for (const tap of [...list].sort((a, b) => (a.at || 0) - (b.at || 0))) {
    ids.push(tap.id);
    if (known.has(tap.id)) continue;
    known.add(tap.id);
    const name = String(tap.merchant || '').trim() || 'Apple Pay';
    const txn = {
      type: 'expense',
      name,
      amount: Math.round(Number(tap.amount) * 100) / 100,
      date: toISODate(new Date(tap.at || Date.now())),
      category: categoryFor(name, memory),
      notes: '',
      source: 'wallet',
      walletTapId: tap.id,
      ...(tap.card ? { card: String(tap.card).slice(0, 60) } : {}),
    };
    // Already here from the bank: just remember the tap belongs to it.
    const i = transactions.findIndex((t) => t.bankTxnId && !t.walletTapId && sameWalletPurchase(txn, t));
    if (i >= 0) {
      transactions[i] = { ...transactions[i], walletTapId: tap.id };
      matched += 1;
      continue;
    }
    fresh.push({ ...txn, id: newId() });
  }
  if (!fresh.length && !matched) return { state, added: 0, matched: 0, ids };
  transactions = [...fresh.reverse(), ...transactions];
  return { state: { ...state, transactions }, added: fresh.length, matched, ids };
}

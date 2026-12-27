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
 *
 * Bank alert emails (server/mail) come through here too, with source 'email', and follow the same
 * rules. One purchase can be heard about by tap, email, bank and by hand: whichever comes first
 * makes the entry, and the others only mark it (walletTapId, or alsoSeen for a second one).
 * A reversal email takes back an unconfirmed purchase; a refund comes in as income.
 */
import { toISODate } from './formatters.js';
import { buildMerchantMemory, normalizeMerchant, recallCategory } from './insights.js';
import { keywordCategory } from './categorySuggest.js';

const dayDiff = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 86400000);

// A restaurant or taxi can add a tip after the tap, so the bank's amount may be higher.
export const TIP_ALLOWANCE = 0.3;

/** Logged the moment it happened, ahead of the bank: the bank's amount is the final one. */
export const isCaptured = (t) => t.source === 'wallet' || t.source === 'email';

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
  if (tap.type !== bank.type || dayDiff(tap.date, bank.date) > 3) return false;
  const a = Number(tap.amount) || 0;
  const b = Number(bank.amount) || 0;
  if (Math.abs(a - b) < 0.005) return true;
  return tap.type === 'expense' && b > a && b <= a * (1 + TIP_ALLOWANCE) + 0.005 && sameMerchant(tap.name, bank.name);
}

const sourceOf = (item) => (item.source === 'email' ? 'email' : 'wallet');
const heardIds = (t) => [t.walletTapId, ...(t.alsoSeen || [])].filter(Boolean);
const heardBy = (t, source) => t.source === source || heardIds(t).some((id) => id.startsWith('em_') === (source === 'email'));

/**
 * The entry this tap or email is about, if it's already in the data: from the bank, typed by
 * hand, or from the other of the two. Never one already heard from the same source (two coffees
 * on one day are two coffees).
 */
function findExisting(transactions, txn, source) {
  const amount = Number(txn.amount);
  const close = (t) => t.type === txn.type && !heardBy(t, source)
    && (t.bankTxnId
      ? sameWalletPurchase(txn, t) && dayDiff(t.date, txn.date) <= (source === 'email' ? 2 : 3)
      : Math.abs((Number(t.amount) || 0) - amount) < 0.005 && dayDiff(t.date, txn.date) <= (source === 'email' || isCaptured(t) ? 1 : 0));
  return transactions.findIndex(close);
}

/**
 * Add taps and bank emails to the data. Returns { state, added, matched, ids }: `ids` are all of
 * them that are now in the data (to claim on the server), `added` how many became new entries.
 */
export function applyWalletTaps(state, taps, newId) {
  const list = (Array.isArray(taps) ? taps : []).filter((t) => t && typeof t.id === 'string' && Number(t.amount) > 0);
  if (!list.length) return { state, added: 0, matched: 0, ids: [] };
  const deleted = state.deletedTransactions || [];
  const known = new Set([...state.transactions, ...deleted].flatMap(heardIds));
  const memory = buildMerchantMemory(state.transactions.filter((t) => t.source !== 'bank' || t.categoryEdited || t.categoryConfirmed));
  const reviewIncome = Boolean(state.settings?.reviewBankIncome);

  let transactions = [...state.transactions];
  const fresh = [];
  const ids = [];
  let matched = 0;
  let removed = 0;
  for (const tap of [...list].sort((a, b) => (a.at || 0) - (b.at || 0))) {
    ids.push(tap.id);
    if (known.has(tap.id)) continue;
    known.add(tap.id);
    const source = sourceOf(tap);
    if (tap.type === 'reversal') {
      // Only what no bank line has confirmed: the bank removes its own reversed charges.
      const gone = (t) => isCaptured(t) && !t.bankTxnId && t.type === 'expense' && Math.abs((Number(t.amount) || 0) - Number(tap.amount)) < 0.005
        && Math.abs(Date.parse(t.date) - (tap.at || Date.now())) <= 7 * 86400000;
      const i = fresh.findIndex(gone);
      if (i >= 0) fresh.splice(i, 1);
      else {
        const j = transactions.findIndex(gone);
        if (j >= 0) { transactions.splice(j, 1); removed += 1; }
      }
      continue;
    }
    const type = tap.type === 'income' ? 'income' : 'expense';
    const name = String(tap.merchant || '').trim() || (source === 'email' ? 'Bank alert' : 'Apple Pay');
    const txn = {
      type,
      name,
      amount: Math.round(Number(tap.amount) * 100) / 100,
      date: toISODate(new Date(tap.at || Date.now())),
      category: tap.refund ? 'Refund' : recallCategory(memory, name, type) || keywordCategory(name, type)?.category || 'Other',
      notes: '',
      source,
      walletTapId: tap.id,
      ...(tap.card ? { card: String(tap.card).slice(0, 60) } : {}),
    };
    // Already here: just remember this one belongs to it.
    let at = findExisting(transactions, txn, source);
    const mark = (t) => (t.walletTapId ? { ...t, alsoSeen: [...(t.alsoSeen || []), tap.id] } : { ...t, walletTapId: tap.id });
    if (at >= 0) {
      transactions[at] = mark(transactions[at]);
      matched += 1;
      continue;
    }
    at = findExisting(fresh, txn, source);
    if (at >= 0) {
      fresh[at] = mark(fresh[at]);
      matched += 1;
      continue;
    }
    // Deposits the person wants to check first wait for the bank's copy.
    if (type === 'income' && !tap.refund && reviewIncome) continue;
    fresh.push({ ...txn, id: newId() });
  }
  if (!fresh.length && !matched && !removed) return { state, added: 0, matched: 0, ids };
  transactions = [...fresh.reverse(), ...transactions];
  return { state: { ...state, transactions }, added: fresh.length, matched, ids };
}

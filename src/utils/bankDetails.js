/**
 * Turning the extra facts a bank sends (t.bank, see server/plaid.js pickDetails and
 * csvParser rowDetails) into plain words for the Activity page. Pure functions.
 */

const shortDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const words = (code) => {
  const s = String(code || '').toLowerCase().replace(/_/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
};

/** "FOOD_AND_DRINK" + "FOOD_AND_DRINK_COFFEE" → "Food and drink › Coffee". */
export function bankCategoryLabel(primary, detailed) {
  if (!primary && !detailed) return '';
  if (!primary) return words(detailed);
  const top = words(primary);
  if (!detailed || detailed === primary || !detailed.startsWith(`${primary}_`)) return top;
  const sub = words(detailed.slice(primary.length + 1));
  return sub && sub.toLowerCase() !== 'other' ? `${top} › ${sub}` : top;
}

const CONFIDENCE = {
  VERY_HIGH: 'very sure',
  HIGH: 'sure',
  MEDIUM: 'fairly sure',
  LOW: 'not sure',
};

const CHANNEL = { online: 'Online', 'in store': 'In store' };

/** Every bank account the app knows, by id. */
export function accountsById(bankLinks = []) {
  const map = new Map();
  for (const link of bankLinks) {
    for (const a of link.accounts || []) map.set(a.id, { ...a, institution: link.institution });
  }
  return map;
}

export function accountLabel(account) {
  if (!account) return '';
  const name = account.shortName || account.name || account.institution || 'Account';
  return account.mask ? `${name} ••${account.mask}` : name;
}

function place(b) {
  const parts = [b.city, b.region].filter(Boolean);
  if (b.country && b.country !== 'US') parts.push(b.country);
  return parts.join(', ');
}

function howPaid(b) {
  const parts = [];
  if (CHANNEL[b.paymentChannel]) parts.push(CHANNEL[b.paymentChannel]);
  if (b.paymentMethod) parts.push(b.paymentMethod);
  if (b.paidVia) parts.push(`via ${b.paidVia}`);
  else if (b.paymentProcessor) parts.push(`via ${b.paymentProcessor}`);
  return parts.join(' · ');
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * Short extra bits for a transaction's one-line summary, e.g. ["In store, Oakland", "Chase ••1234"].
 * Empty when there's nothing more than the name and amount.
 */
export function bankSummary(t, accounts) {
  const b = t.bank || {};
  const out = [];
  const where = [CHANNEL[b.paymentChannel], place(b)].filter(Boolean).join(', ');
  if (where) out.push(where);
  else if (b.paidVia) out.push(`via ${b.paidVia}`);
  const account = accounts?.get?.(t.accountId);
  if (account) out.push(accountLabel(account));
  if (b.authorizedDate && b.authorizedDate !== t.date) out.push(`bought ${shortDate(b.authorizedDate)}`);
  return out;
}

/**
 * The full list of what the bank told us, as [label, value] rows for a details panel.
 * Only rows with something worth saying; nothing that repeats the name, amount or date shown.
 */
export function bankDetailRows(t, accounts) {
  const b = t.bank || {};
  const rows = [];
  const add = (label, value) => { if (value) rows.push([label, String(value)]); };

  if (b.merchant && !same(b.merchant, t.name)) add('Merchant', b.merchant);
  if (b.description && !same(b.description, t.name)) add('On your statement', b.description);
  const account = accounts?.get?.(t.accountId);
  add('Account', account ? `${accountLabel(account)}${account.institution ? ` (${account.institution})` : ''}` : '');
  if (b.authorizedDate && b.authorizedDate !== t.date) {
    add('Date', `Bought ${shortDate(b.authorizedDate)}, posted ${shortDate(t.date)}`);
  }
  add('How you paid', howPaid(b));
  add('Where', place(b));
  const cat = bankCategoryLabel(b.bankCategory, b.bankDetailed);
  if (cat) add('Bank’s category', CONFIDENCE[b.bankConfidence] ? `${cat} (bank is ${CONFIDENCE[b.bankConfidence]})` : cat);
  add('Website', b.website);
  add('Check number', b.checkNumber);
  if (b.currency) add('Currency', b.currency);
  for (const [k, v] of Object.entries(b.extra || {})) add(k, v);
  return rows;
}

/** Text the Activity search should also match: merchant, statement text, city, extra columns. */
export function bankSearchText(t) {
  const b = t.bank;
  if (!b) return '';
  return [b.merchant, b.description, b.city, b.paidVia, b.website, ...Object.values(b.extra || {})]
    .filter(Boolean).join(' ').toLowerCase();
}

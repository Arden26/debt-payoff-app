/**
 * Bank and card alert emails → { type, amount, merchant, card }. Deliberately strict: a mail
 * only counts when it comes from a known bank or payment service, passes the mail server's
 * sender check, and says plainly that money was spent or received. Anything unsure is skipped;
 * the bank sync still brings it later.
 */
export const SENDERS = {
  'chase.com': 'Chase',
  'bankofamerica.com': 'Bank of America',
  'wellsfargo.com': 'Wells Fargo',
  'citi.com': 'Citi',
  'citibank.com': 'Citi',
  'capitalone.com': 'Capital One',
  'discover.com': 'Discover',
  'americanexpress.com': 'Amex',
  'usbank.com': 'U.S. Bank',
  'pnc.com': 'PNC',
  'td.com': 'TD Bank',
  'tdbank.com': 'TD Bank',
  'truist.com': 'Truist',
  'regions.com': 'Regions',
  'citizensbank.com': 'Citizens',
  '53.com': 'Fifth Third',
  'ally.com': 'Ally',
  'sofi.com': 'SoFi',
  'chime.com': 'Chime',
  'revolut.com': 'Revolut',
  'navyfederal.org': 'Navy Federal',
  'usaa.com': 'USAA',
  'schwab.com': 'Schwab',
  'synchrony.com': 'Synchrony',
  'synchronybank.com': 'Synchrony',
  'barclaycardus.com': 'Barclays',
  'paypal.com': 'PayPal',
  'venmo.com': 'Venmo',
  'cash.app': 'Cash App',
  'square.com': 'Cash App',
  'zellepay.com': 'Zelle',
};

export function senderDomain(from) {
  const address = String(from || '').match(/<([^<>]+)>\s*$/)?.[1] || String(from || '').trim();
  const host = address.split('@')[1]?.toLowerCase().replace(/[^a-z0-9.-]/g, '') || '';
  return Object.keys(SENDERS).find((d) => host === d || host.endsWith(`.${d}`)) || null;
}

const MONEY = String.raw`\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)`;
const re = (s) => new RegExp(s.replace(/\$\$/g, MONEY), 'i');

// Never a purchase or a deposit, whatever amounts it mentions.
const SKIP_SUBJECT = /\b(statement|payment (is )?(due|received|scheduled|posted|confirmation)|balance (alert|summary|update)|declined|reversed|refund|request(ed|s)? (money|\$)|verification|security code|offer|reward|credit score|transfer)\b/i;
const SKIP_TEXT = /\b(was declined|has been declined|payment (to your (credit )?card|is due)|between your accounts|to your (savings|checking) account ending)\b/i;

const INCOME = [
  re(String.raw`direct deposit (?:of|for) $$`),
  re(String.raw`(?:a |your )?$$ direct deposit`),
  re(String.raw`deposit (?:of|for) $$ (?:was |has been )?(?:made|posted|received|credited)`),
  re(String.raw`you(?:'ve| have)? (?:received|got) $$`),
  re(String.raw`(?:sent|paid) you $$`),
];
const EXPENSE = [
  re(String.raw`you (?:made|authorized) an? $$ (?:transaction|purchase|charge|payment)`),
  re(String.raw`(?:your )?$$ (?:transaction|purchase|charge)(?= (?:with|at|was)\b)`),
  re(String.raw`(?:an? )?(?:transaction|purchase|charge|withdrawal|payment) (?:of|for|in the amount of) $$`),
  re(String.raw`(?:in the amount of) $$`),
  re(String.raw`you (?:spent|paid|sent) (?:a payment of )?$$`),
  re(String.raw`you paid [^\n$]{2,60}? $$`),
  re(String.raw`$$ (?:was )?(?:charged|spent|withdrawn|debited)`),
];
// A table of labelled lines ("Amount: $4.50"), trusted only when the mail is about a transaction.
const LABELLED = re(String.raw`(?:^|\n)\s*(?:transaction )?amount\s*:?\s*\n?\s*$$`);
const ABOUT_SPENDING = /\b(transaction|purchase|charge|debit card|credit card|withdrawal)\b/i;

const END = String.raw`(?=\s+(?:on|was|has|for|is|in|with|from your|using|exceed\w*)\b|\s+\$|\s*[.,!](?:\s|$)|\s*\n|\s*$)`;
const NAME = String.raw`([A-Za-z0-9][^\n$]{1,58}?)`;
const LABEL_NAME = re(String.raw`(?:^|\n)\s*(?:merchant(?: name)?|where|description|at)\s*:\s*\n?\s*([^\n]{2,60})`);

function merchantFrom(body, hit, type) {
  const label = body.match(LABEL_NAME)?.[1];
  if (label) return label;
  const after = body.slice(hit.index + hit[0].length, hit.index + hit[0].length + 120);
  const before = body.slice(Math.max(0, hit.index - 120), hit.index);
  const paid = hit[0].match(re(String.raw`^you paid ${NAME} $$`))?.[1];
  if (paid && !/^a payment/i.test(paid)) return paid;
  const word = type === 'income' ? 'from' : '(?:at|with|to)';
  return after.match(new RegExp(String.raw`^[^\n]{0,30}?\b${word} ${NAME}${END}`, 'i'))?.[1]
    || before.match(new RegExp(String.raw`\b(?:${type === 'income' ? 'from' : 'at'}) ${NAME}(?=,| a | an )`, 'i'))?.[1]
    || (type === 'income' ? before.match(new RegExp(String.raw`(?:^|\n)${NAME} $`))?.[1] : '')
    || '';
}

/**
 * A message from readMessage() → { type, amount, merchant, card } or null.
 */
export function parseAlert(msg) {
  const domain = senderDomain(msg?.from);
  if (!domain) return null;
  // The receiving server's verdict: a forged "From: your bank" fails here.
  if (/\bdmarc=(fail|none|temperror|permerror)\b/i.test(msg.auth || '')) return null;
  const subject = String(msg.subject || '');
  if (SKIP_SUBJECT.test(subject)) return null;
  const body = `${subject}\n${msg.text || ''}`;
  if (SKIP_TEXT.test(body)) return null;

  let type = null;
  let hit = null;
  for (const [kind, patterns] of [['income', INCOME], ['expense', EXPENSE]]) {
    for (const p of patterns) {
      hit = body.match(p);
      if (hit) { type = kind; break; }
    }
    if (hit) break;
  }
  if (!hit && ABOUT_SPENDING.test(body)) {
    hit = body.match(LABELLED);
    if (hit) type = 'expense';
  }
  if (!hit) return null;
  const amount = Number(hit[1].replace(/,/g, ''));
  if (!(amount > 0) || amount >= 100000) return null;

  const merchant = merchantFrom(body, hit, type).replace(/\s+/g, ' ').replace(/^(?:the )|[\s*:.,-]+$/gi, '').trim().slice(0, 60);
  const last4 = body.match(/(?:ending(?: in)?|last (?:4|four)(?: digits)?|\.\.\.|x{2,}|\*{2,}|•{2,})\s*:?\s*(\d{4})\b/i)?.[1];
  const bank = SENDERS[domain];
  return { type, amount, merchant: merchant || bank, card: last4 ? `${bank} ••${last4}` : bank };
}

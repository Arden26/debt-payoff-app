import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import { parseAlert, explainAlert } from '../../../server/mail/alerts.js';
import { runMail } from '../../../server/mail/run.js';
import { lockSecret } from '../../../server/mail/sync.js';
import { ensureMailSchema, saveLink, unclaimedItems } from '../../../server/mail/store.js';
import { readMessage } from '../../../server/mail/mime.js';
import { readImap } from '../../../server/mail/read.js';
import { handleMail } from '../../../server/mail/api.js';
import { applyWalletTaps } from '../walletTaps.js';
import { applyBankSync } from '../bankSync.js';
import { toISODate } from '../formatters.js';

const alert = (subject, text = '', from = 'Chase <no.reply.alerts@chase.com>', auth = 'mx; dmarc=pass') =>
  parseAlert({ from, subject, text, auth });

describe('reading bank alert emails', () => {
  it.each([
    ['Your $12.34 transaction with STARBUCKS', '', 'expense', 12.34, 'STARBUCKS'],
    ['You made a $1,204.00 transaction with AMAZON.COM', '', 'expense', 1204, 'AMAZON.COM'],
    ['A $8.50 transaction was made at BLUE BOTTLE on your card', '', 'expense', 8.5, 'BLUE BOTTLE'],
    ['Credit card transaction exceeds alert limit', 'Amount: $23.10\nDate: December 24\nWhere: TRADER JOES #12', 'expense', 23.1, 'TRADER JOES #12'],
    ['A new transaction was charged to your account', 'On December 24, at SHELL OIL, a pending purchase in the amount of $40.00 was placed.', 'expense', 40, 'SHELL OIL'],
    ['You sent money', 'You paid Alex Kim $20.00', 'expense', 20, 'Alex Kim'],
    ['Deposit alert', 'You have a direct deposit of $1,500.00 from ACME PAYROLL.', 'income', 1500, 'ACME PAYROLL'],
    ['Sam Lee paid you $15.00', '', 'income', 15, 'Sam Lee'],
  ])('%s', (subject, text, type, amount, merchant) => {
    expect(alert(subject, text)).toMatchObject({ type, amount, merchant });
  });

  it('names the card when the mail does', () => {
    expect(alert('Your $5.00 transaction with CAFE', 'Card ending in 4321').card).toBe('Chase ••4321');
  });

  it.each([
    ['Your statement is ready', 'Amount: $300.00 transaction'],
    ['Your payment is due', 'A payment of $35.00'],
    ['Transaction declined', 'A purchase of $12.00 was declined'],
    ['Payment received', 'We received your payment of $200.00'],
    ['Balance alert', 'Your balance is $12.00'],
    ['Earn $200 with this offer', 'Make a purchase of $500.00'],
    ['Zelle transfer', 'You sent $50.00'],
  ])('skips "%s"', (subject, text) => {
    expect(alert(subject, text)).toBeNull();
  });

  it('only trusts real bank senders that pass the mail server’s check', () => {
    const subject = 'Your $12.34 transaction with STARBUCKS';
    expect(alert(subject, '', 'Chase <alerts@chase.com.evil.io>')).toBeNull();
    expect(alert(subject, '', 'alerts@notchase.com')).toBeNull();
    expect(alert(subject, '', 'alerts@chase.com', 'mx; dmarc=fail')).toBeNull();
    expect(alert(subject, '', 'alerts@e.chase.com')).toBeTruthy();
  });

  it('decodes HTML, quoted-printable and encoded subjects', () => {
    const raw = [
      'From: =?utf-8?B?QmFuayBvZiBBbWVyaWNh?= <onlinebanking@ealerts.bankofamerica.com>',
      'Subject: =?utf-8?Q?Debit_card_transaction_alert?=',
      'Content-Type: multipart/alternative; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<table><tr><td>Amount:</td><td>=2412.00</td></tr><tr><td>Where:</td><td>TARGET &amp; CO</td></tr></table>',
      '--b1--',
    ].join('\r\n');
    const msg = readMessage(raw);
    expect(parseAlert(msg)).toMatchObject({ type: 'expense', amount: 12, merchant: 'TARGET & CO' });
  });
});

const RAW = 'From: alerts@chase.com\r\nSubject: Your $4.50 transaction with BLUE BOTTLE\r\nMessage-ID: <m1@chase.com>\r\nDate: Thu, 24 Dec 2026 10:00:00 -0800\r\n\r\nThanks';

/** A pretend IMAP server behind a socket. */
function server({ password = 'pw', messages = { 7: RAW } } = {}) {
  const sent = [];
  let out;
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const push = (s) => out.enqueue(enc(s));
  const readable = new ReadableStream({ start(c) { out = c; push('* OK ready\r\n'); } });
  const writable = new WritableStream({
    write(chunk) {
      const line = new TextDecoder().decode(chunk).trim();
      sent.push(line);
      const [tag, cmd] = line.split(' ');
      if (cmd === 'LOGIN') push(line.includes(`"${password}"`) ? `${tag} OK\r\n` : `${tag} NO bad\r\n`);
      else if (cmd === 'EXAMINE') push(`* OK [UIDVALIDITY 1]\r\n* OK [UIDNEXT 8]\r\n${tag} OK\r\n`);
      else if (line.includes('SEARCH')) push(`* SEARCH ${Object.keys(messages).join(' ')}\r\n${tag} OK\r\n`);
      else if (line.includes('FETCH')) {
        const uids = line.split(' ')[3].split(',');
        for (const uid of uids) push(`* 1 FETCH (UID ${uid} BODY[] {${messages[uid].length}}\r\n${messages[uid]})\r\n`);
        push(`${tag} OK\r\n`);
      }
    },
  });
  return { socket: { readable, writable, close: async () => {} }, sent };
}

describe('IMAP', () => {
  const now = Date.parse('2026-12-24T20:00:00Z');
  it('reads new alerts without changing the mailbox, then only newer ones', async () => {
    const first = server();
    const { items, cursor } = await readImap(first.socket, { user: 'a@icloud.com', password: 'pw', now });
    expect(items).toEqual([expect.objectContaining({ amount: 4.5, merchant: 'BLUE BOTTLE', id: expect.stringMatching(/^em_[0-9a-f]{20}$/) })]);
    expect(cursor).toEqual({ uidValidity: 1, lastUid: 7 });
    expect(first.sent.some((l) => l.includes('EXAMINE'))).toBe(true);
    expect(first.sent.some((l) => l.includes('SELECT'))).toBe(false);

    const again = server();
    expect((await readImap(again.socket, { user: 'a@icloud.com', password: 'pw', cursor, now })).items).toEqual([]);
  });

  it('says so when the password is wrong', async () => {
    await expect(readImap(server().socket, { user: 'a@icloud.com', password: 'nope', now })).rejects.toMatchObject({ code: 'bad_login' });
  });
});

let DatabaseSync = null;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); } catch { /* older Node */ }

function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (query, args = []) => ({
    bind: (...a) => stmt(query, a),
    run: async () => { sql.prepare(query).run(...args); return { success: true }; },
    first: async () => sql.prepare(query).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...args) }),
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())), sql };
}

(DatabaseSync ? describe : describe.skip)('/api/mail', () => {
  // Long like a real app password: two letters turn up in random sealed text by chance.
  const APP_PASSWORD = 'abcdefghijklmnop';
  const env = { USAGE_DB: null, SUPABASE_KEY: 'k'.repeat(40) };
  const now = Date.parse('2026-12-24T20:00:00Z');
  const call = async (body, userId = 'u1', at = now) => {
    const res = await handleMail({
      request: new Request('https://app.test/api/mail', body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      env, userId, now: at, openSocket: () => server({ password: APP_PASSWORD }).socket,
    });
    return res.json();
  };

  it('connects with the password sealed, hands out items until claimed, and disconnects', async () => {
    env.USAGE_DB = fakeD1();
    expect(await call({ action: 'connect', email: 'a@icloud.com', password: 'bad' })).toEqual({ error: 'bad_login' });
    expect(await call({ action: 'connect', email: 'a@outlook.com', password: 'pw' })).toEqual({ error: 'unsupported' });
    const { links } = await call({ action: 'connect', email: 'A@icloud.com', password: 'abcd efgh ijkl mnop' });
    expect(links).toEqual([expect.objectContaining({ address: 'a@icloud.com', kind: 'imap' })]);
    expect(env.USAGE_DB.sql.prepare('SELECT secret FROM mail_links').get().secret).not.toContain(APP_PASSWORD);

    const synced = await call({ action: 'sync' }, 'u1', now + 120000);
    expect(synced.items).toHaveLength(1);
    expect((await call({ action: 'sync' }, 'u2')).items).toEqual([]);
    await call({ action: 'claim', ids: [synced.items[0].id] });
    expect((await call({ action: 'sync' }, 'u1', now + 240000)).items).toEqual([]);
    expect((await call({ action: 'remove', address: 'a@icloud.com' })).links).toEqual([]);
  });
});

describe('email, tap and bank count one purchase once', () => {
  let n = 0;
  const newId = () => `id${++n}`;
  const at = new Date(2026, 11, 24, 12).getTime();
  const day = toISODate(new Date(at));
  const email = (over = {}) => ({ id: 'em_00000000000000000001', source: 'email', type: 'expense', amount: 4.5, merchant: 'BLUE BOTTLE', at, ...over });
  const tap = { id: 'wt_00000000000000000001', amount: 4.5, merchant: 'Blue Bottle', at };
  const base = (over = {}) => ({
    transactions: [], debts: [], settings: {},
    bankLinks: [{ itemId: 'i', accounts: [], cursor: '', status: 'ok' }], ...over,
  });
  const bank = (state, over = {}) => applyBankSync(state, {
    itemId: 'i',
    result: { added: [{ id: 'tx1', accountId: 'a', accountType: 'credit', amount: 4.5, date: day, name: 'BLUE BOTTLE #12', category: 'FOOD_AND_DRINK', ...over }] },
  }, newId);

  it('email first: the bank later confirms it', () => {
    const a = applyWalletTaps(base(), [email()], newId).state;
    const b = bank(a);
    expect(b.transactions).toHaveLength(1);
    expect(b.transactions[0]).toMatchObject({ source: 'email', bankTxnId: 'tx1' });
  });

  it('bank first: the email adds nothing', () => {
    const r = applyWalletTaps(bank(base()), [email()], newId);
    expect(r.added).toBe(0);
    expect(r.state.transactions).toHaveLength(1);
  });

  it.each([[[tap, email()]], [[email(), tap]]])('a tap and an email are one purchase, then the bank too', (list) => {
    const one = applyWalletTaps(base(), [list[0]], newId).state;
    const two = applyWalletTaps(one, [list[1]], newId).state;
    const three = bank(two);
    expect(three.transactions).toHaveLength(1);
    expect(applyWalletTaps(three, list, newId).added).toBe(0);
  });

  it('matches something typed in by hand, but keeps two real coffees', () => {
    const typed = base({ transactions: [{ id: 'm', type: 'expense', amount: 4.5, date: day, name: 'Coffee' }] });
    expect(applyWalletTaps(typed, [email()], newId).state.transactions).toHaveLength(1);
    const two = applyWalletTaps(base(), [email(), email({ id: 'em_00000000000000000002' })], newId);
    expect(two.added).toBe(2);
  });

  it('a deposit comes in as income and waits when deposits are reviewed', () => {
    const pay = email({ type: 'income', amount: 900, merchant: 'ACME' });
    expect(applyWalletTaps(base(), [pay], newId).state.transactions[0].type).toBe('income');
    expect(applyWalletTaps(base({ settings: { reviewBankIncome: true } }), [pay], newId).added).toBe(0);
  });
});

describe('deposits, refunds, reversals and what gets skipped', () => {
  const bofa = 'Bank of America <onlinebanking@ealerts.bankofamerica.com>';
  it.each([
    ['Direct deposit credited to your account', 'Amount: $697.00\nFrom: ACME PAYROLL\nTo your checking account ending in 1234', { type: 'income', amount: 697, merchant: 'ACME PAYROLL' }],
    ['Your debit card was used', 'Amount: $14.20\nCard ending in 9876\nPurchase made at: CHIPOTLE 1234\nPurchase date: December 27', { type: 'expense', amount: 14.2, merchant: 'CHIPOTLE 1234' }],
    ['A refund was posted', 'A refund of $19.99 from TARGET was posted to your card.', { type: 'income', amount: 19.99, merchant: 'TARGET', refund: true }],
    ['Transaction reversed', 'Your $8.00 purchase at SHELL was reversed.', { type: 'reversal', amount: 8 }],
  ])('%s', (subject, text, want) => {
    expect(alert(subject, text, bofa)).toMatchObject(want);
  });

  it('says why a bank mail was skipped, and ignores everyone else', () => {
    const why = (subject, from = bofa, auth = '') => explainAlert({ from, subject, text: '', auth }).skip;
    expect(why('Your statement is ready')).toBe('notice');
    expect(why('Something new')).toBe('wording');
    expect(why('Something new', bofa, 'bimi=none; dmarc=fail')).toBe('unverified');
    expect(why('Hi', 'friend@example.com')).toBe('sender');
  });

  it('keeps every authentication result, not only the first', () => {
    const msg = readMessage('Authentication-Results: bimi.icloud.com; bimi=skipped\r\nAuthentication-Results: dmarc.icloud.com; dmarc=fail\r\n\r\nx');
    expect(msg.auth).toContain('dmarc=fail');
  });

  const at = new Date(2026, 11, 24, 12).getTime();
  const email = (over = {}) => ({ id: 'em_00000000000000000001', source: 'email', type: 'expense', amount: 8, merchant: 'SHELL', at, ...over });
  const base = { transactions: [], debts: [], settings: { reviewBankIncome: true }, bankLinks: [] };
  let n = 0;
  const newId = () => `r${++n}`;

  it('a reversal takes back the purchase, and a refund comes in as money back', () => {
    const bought = applyWalletTaps(base, [email()], newId).state;
    const back = applyWalletTaps(bought, [email({ id: 'em_00000000000000000002', type: 'reversal' })], newId);
    expect(back.state.transactions).toHaveLength(0);
    const refund = applyWalletTaps(base, [email({ type: 'income', refund: true })], newId);
    expect(refund.state.transactions[0]).toMatchObject({ type: 'income', category: 'Refund' });
  });

  it('the bank’s amount with the tip replaces the email’s, counted once', () => {
    const one = applyWalletTaps({ ...base, bankLinks: [{ itemId: 'i', accounts: [], cursor: '', status: 'ok' }] }, [email({ merchant: 'THAI HOUSE', amount: 30 })], newId).state;
    const two = applyBankSync(one, { itemId: 'i', result: { added: [{ id: 'tx', accountId: 'a', accountType: 'depository', amount: 36, date: toISODate(new Date(at)), name: 'THAI HOUSE SF', category: 'FOOD_AND_DRINK' }] } }, newId);
    expect(two.transactions).toHaveLength(1);
    expect(two.transactions[0]).toMatchObject({ amount: 36, bankTxnId: 'tx' });
  });
});

(DatabaseSync ? describe : describe.skip)('the background read', () => {
  const now = Date.parse('2026-12-24T20:00:00Z');
  it('reads with the app closed, once per alert, and leaves it for the app', async () => {
    const db = fakeD1();
    db.sql.prepare('CREATE TABLE users (id TEXT PRIMARY KEY)').run();
    db.sql.prepare("INSERT INTO users VALUES ('u1')").run();
    const env = { USAGE_DB: db, SUPABASE_KEY: 'k'.repeat(40) };
    await ensureMailSchema(db);
    await saveLink(db, 'u1', { address: 'a@icloud.com', kind: 'imap', secret: await lockSecret(env, 'u1', 'pw') }, 0);
    const run = (at) => runMail(env, { openSocket: () => server().socket, now: at });
    expect(await run(now)).toMatchObject({ mailboxes: 1, alerts: 1 });
    expect(await run(now + 60000)).toMatchObject({ mailboxes: 0 });
    expect(await run(now + 600000)).toMatchObject({ mailboxes: 1, alerts: 0 });
    expect(await unclaimedItems(db, 'u1')).toHaveLength(1);
    expect(JSON.parse(db.sql.prepare('SELECT stats FROM mail_links').get().stats)).toMatchObject({ read: 1, lastAlert: expect.any(Number) });
  });
});

/** Which mail server an address uses, and where its app password is made. */
const PROVIDERS = [
  { id: 'gmail', name: 'Gmail', domains: ['gmail.com', 'googlemail.com'], host: 'imap.gmail.com', help: 'https://myaccount.google.com/apppasswords' },
  { id: 'icloud', name: 'Apple Mail (iCloud)', domains: ['icloud.com', 'me.com', 'mac.com'], host: 'imap.mail.me.com', help: 'https://account.apple.com/account/manage' },
  { id: 'yahoo', name: 'Yahoo Mail', domains: ['yahoo.com', 'ymail.com', 'rocketmail.com'], host: 'imap.mail.yahoo.com', help: 'https://login.yahoo.com/account/security' },
  { id: 'aol', name: 'AOL Mail', domains: ['aol.com'], host: 'imap.aol.com', help: 'https://login.aol.com/account/security' },
  { id: 'fastmail', name: 'Fastmail', domains: ['fastmail.com', 'fastmail.fm'], host: 'imap.fastmail.com', help: 'https://app.fastmail.com/settings/security/apps' },
];
// Microsoft turned password sign-in off for these.
const NOT_YET = ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'];

export function providerFor(email) {
  const domain = String(email || '').trim().toLowerCase().split('@')[1];
  if (!domain) return null;
  if (NOT_YET.includes(domain)) return { id: 'microsoft', name: 'Outlook', unsupported: true };
  return PROVIDERS.find((p) => p.domains.includes(domain)) || null;
}

export const isEmail = (v) => typeof v === 'string' && v.length <= 120 && /^[^\s@"\\]+@[^\s@"\\]+\.[a-z]{2,}$/i.test(v.trim());

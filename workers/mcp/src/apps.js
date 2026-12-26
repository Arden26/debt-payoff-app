/** Agent apps the one-tap page may hand access to. Any other app needs the password. */
const KNOWN_HOSTS = ['claude.ai', 'claude.com', 'muse.ai', 'meta.ai', 'meta.com', 'chatgpt.com', 'openai.com'];
/** Arden's own apps, at exactly these addresses: the attendance app logs school payments here. */
const OWN_HOSTS = ['tw-attendance.spotterlink.app', 'my-attendance-log.pages.dev'];
export const isKnownHost = (host) => OWN_HOSTS.includes(host) || KNOWN_HOSTS.some((h) => host === h || String(host || '').endsWith(`.${h}`));

/** Where each Connect button goes. Fixed here, so /start can't send anyone anywhere else. */
export function startUrl(to, resource) {
  if (to === 'claude') {
    const q = new URLSearchParams({ modal: 'add-custom-connector', connectorName: 'FinanceOS', connectorUrl: resource });
    return `https://claude.ai/customize/connectors?${q}`;
  }
  if (to === 'muse') return 'https://muse.ai/';
  return null;
}

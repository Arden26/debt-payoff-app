/** Agent apps the one-tap page may hand access to. Any other app needs the password. */
const KNOWN_HOSTS = ['claude.ai', 'claude.com', 'muse.ai', 'meta.ai', 'meta.com', 'chatgpt.com', 'openai.com'];
export const isKnownHost = (host) => KNOWN_HOSTS.some((h) => host === h || String(host || '').endsWith(`.${h}`));

/** Where each Connect button goes. Fixed here, so /start can't send anyone anywhere else. */
export function startUrl(to, resource) {
  if (to === 'claude') {
    const q = new URLSearchParams({ modal: 'add-custom-connector', connectorName: 'FinanceOS', connectorUrl: resource });
    return `https://claude.ai/customize/connectors?${q}`;
  }
  if (to === 'muse') return 'https://muse.ai/';
  return null;
}

/** What public/_headers sends for an address, by Cloudflare Pages' own rules. */
import { readFileSync } from 'node:fs';

const rules = [];
for (const line of readFileSync(new URL('../public/_headers', import.meta.url), 'utf8').split('\n')) {
  const text = line.trim();
  if (!text || text.startsWith('#')) continue;
  if (/^(\/|https:\/\/)/.test(text)) {
    const pattern = text.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    rules.push({ host: text.startsWith('https://'), match: new RegExp(`^${pattern}$`), unset: [], set: [] });
  } else if (text.startsWith('! ')) rules.at(-1).unset.push(text.slice(2).trim());
  else rules.at(-1).set.push([text.slice(0, text.indexOf(':')), text.slice(text.indexOf(':') + 1).trim()]);
}

/**
 * Every matching rule applies, in file order. In each, "! Name" takes a header away first, and a
 * header set twice is joined with a comma (for a CSP that means both apply).
 */
export function headersFor(address) {
  const { hostname, pathname } = new URL(address);
  const out = new Headers();
  for (const r of rules) {
    if (!r.match.test(r.host ? `https://${hostname}${pathname}` : pathname)) continue;
    r.unset.forEach((name) => out.delete(name));
    r.set.forEach(([name, value]) => out.append(name, value));
  }
  return Object.fromEntries(out);
}

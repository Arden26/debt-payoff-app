/**
 * Just enough MIME to read a bank's alert: headers, multipart, base64, quoted-printable and
 * HTML to text. Input is the raw message as a latin1 string (one char per byte).
 */
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function decodeBytes(bytes, charset) {
  try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

const fromBase64 = (s) => {
  try { return atob(s.replace(/[^A-Za-z0-9+/]/g, '')); } catch { return ''; }
};
const fromQuoted = (s) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** "=?utf-8?B?…?=" in a header → text. */
export function decodeWords(value) {
  return String(value || '')
    .replace(/(\?=)\s+(=\?)/g, '$1$2')
    .replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, kind, text) => decodeBytes(
      bytesOf(kind.toUpperCase() === 'B' ? fromBase64(text) : fromQuoted(text.replace(/_/g, ' '))), charset,
    ));
}

export function splitMessage(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : '';
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const key = line.slice(0, i).toLowerCase();
    // The first one wins: the receiving server puts its own checks on top.
    if (!(key in headers)) headers[key] = line.slice(i + 1).trim();
    // iCloud writes one of these per check, so keep them all: any failed check counts.
    else if (key === 'authentication-results') headers[key] += `; ${line.slice(i + 1).trim()}`;
  }
  return { headers, body };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', dollar: '$', zwnj: '', zwj: '' };

export function htmlToText(html) {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|tr|li|h\d|table)>|<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (all, name) => ENTITIES[name.toLowerCase()] ?? all);
}

function parts(raw, depth = 0) {
  const { headers, body } = splitMessage(raw);
  const type = headers['content-type'] || 'text/plain';
  const boundary = type.match(/boundary="?([^";]+)"?/i)?.[1];
  if (/^multipart\//i.test(type) && boundary && depth < 5) {
    return body.split(`--${boundary}`).slice(1)
      .filter((p) => !p.startsWith('--'))
      .flatMap((p) => parts(p.replace(/^\r?\n/, ''), depth + 1));
  }
  if (!/^text\//i.test(type)) return [];
  const how = (headers['content-transfer-encoding'] || '').toLowerCase();
  const bytes = how === 'base64' ? fromBase64(body) : how === 'quoted-printable' ? fromQuoted(body) : body;
  return [{ html: /^text\/html/i.test(type), text: decodeBytes(bytesOf(bytes), type.match(/charset="?([^";]+)/i)?.[1]) }];
}

/** Raw message → { from, subject, text, date, messageId, auth }. */
export function readMessage(raw) {
  const { headers } = splitMessage(raw);
  const found = parts(raw);
  const plain = found.find((p) => !p.html && p.text.includes('$'));
  const html = found.find((p) => p.html);
  const text = plain?.text || (html ? htmlToText(html.text) : found[0]?.text || '');
  return {
    from: decodeWords(headers.from),
    subject: decodeWords(headers.subject),
    text: text.replace(/[\u200b-\u200f]|\u034f|\ufeff/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\r?\n ?/g, '\n').replace(/\n{2,}/g, '\n').slice(0, 20000),
    date: Date.parse(headers.date) || null,
    messageId: headers['message-id'] || '',
    auth: headers['authentication-results'] || '',
  };
}

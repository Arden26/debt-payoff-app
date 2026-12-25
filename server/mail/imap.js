/**
 * A very small read-only IMAP client, enough to read new inbox mail: LOGIN, EXAMINE (never
 * SELECT, so nothing is marked read or changed), UID SEARCH and UID FETCH with BODY.PEEK.
 * The socket is injected ({ readable, writable, close }) so it runs on Workers TCP sockets and
 * in tests.
 */
export class MailError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

const enc = new TextEncoder();
const latin = new TextDecoder('latin1'); // one char per byte, so literal lengths stay true
const MAX_RESPONSE = 3 * 1024 * 1024;

export async function openImap(socket, { timeoutMs = 15000 } = {}) {
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  let buf = '';
  let n = 0;

  const more = async () => {
    let timer;
    const late = new Promise((_, no) => { timer = setTimeout(() => no(new MailError('timeout')), timeoutMs); });
    try {
      const { value, done } = await Promise.race([reader.read(), late]);
      if (done) throw new MailError('closed');
      buf += latin.decode(value);
      if (buf.length > MAX_RESPONSE) throw new MailError('too_big');
    } finally {
      clearTimeout(timer);
    }
  };

  /** One response line, with any {n} literals read in and returned separately. */
  const readResponse = async () => {
    let text = '';
    const literals = [];
    for (;;) {
      let end = buf.indexOf('\r\n');
      while (end < 0) { await more(); end = buf.indexOf('\r\n'); }
      const line = buf.slice(0, end);
      buf = buf.slice(end + 2);
      text += line;
      const lit = line.match(/\{(\d+)\}$/);
      if (!lit) return { text, literals };
      const size = Number(lit[1]);
      if (size > MAX_RESPONSE) throw new MailError('too_big');
      while (buf.length < size) await more();
      literals.push(buf.slice(0, size));
      buf = buf.slice(size);
    }
  };

  const command = async (cmd) => {
    const tag = `a${++n}`;
    await writer.write(enc.encode(`${tag} ${cmd}\r\n`));
    const untagged = [];
    for (;;) {
      const r = await readResponse();
      if (r.text.startsWith(`${tag} `)) {
        const status = r.text.slice(tag.length + 1).split(' ')[0].toUpperCase();
        return { ok: status === 'OK', status: r.text, untagged };
      }
      untagged.push(r);
    }
  };

  const quote = (s) => {
    if (/[\r\n\0]/.test(s) || /[^\x20-\x7e]/.test(s)) throw new MailError('bad_login');
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  };

  const greeting = await readResponse();
  if (!/^\* (OK|PREAUTH)/i.test(greeting.text)) throw new MailError('server');

  return {
    async login(user, password) {
      const r = await command(`LOGIN ${quote(user)} ${quote(password)}`);
      if (!r.ok) throw new MailError('bad_login');
    },
    async examine(box = 'INBOX') {
      const r = await command(`EXAMINE ${quote(box)}`);
      if (!r.ok) throw new MailError('server');
      const all = r.untagged.map((u) => u.text).join('\n');
      return {
        uidValidity: Number(all.match(/UIDVALIDITY (\d+)/i)?.[1] || 0),
        uidNext: Number(all.match(/UIDNEXT (\d+)/i)?.[1] || 0),
      };
    },
    async search(criteria) {
      const r = await command(`UID SEARCH ${criteria}`);
      if (!r.ok) throw new MailError('server');
      return r.untagged.filter((u) => /^\* SEARCH/i.test(u.text))
        .flatMap((u) => u.text.slice(8).trim().split(/\s+/).map(Number).filter(Boolean));
    },
    /** [{ uid, data }] where data is the raw bytes (as a latin1 string) of `section`. */
    async fetch(uids, section) {
      if (!uids.length) return [];
      const r = await command(`UID FETCH ${uids.join(',')} (UID ${section})`);
      if (!r.ok) throw new MailError('server');
      return r.untagged
        .filter((u) => /FETCH/i.test(u.text) && u.literals.length)
        .map((u) => ({ uid: Number(u.text.match(/UID (\d+)/i)?.[1] || 0), data: u.literals[0] }));
    },
    async close() {
      try { await writer.write(enc.encode(`a${++n} LOGOUT\r\n`)); } catch { /* already gone */ }
      try { await socket.close(); } catch { /* ignore */ }
    },
  };
}

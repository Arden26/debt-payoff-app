/**
 * Web Push from a Worker, with nothing but WebCrypto (no Node libraries).
 *
 * - VAPID (RFC 8292): every request carries a short ES256 token signed with our private key, so
 *   push services (Apple, Google, Mozilla) know the message comes from this app.
 * - Payload encryption (RFC 8291, "aes128gcm"): only the device that subscribed can read the
 *   message. The push service only ever sees ciphertext.
 *
 * Keys live in Pages secrets: VAPID_PUBLIC_KEY (65-byte uncompressed P-256 point) and
 * VAPID_PRIVATE_KEY (32-byte private scalar), both base64url. VAPID_SUBJECT is a mailto: or
 * https: contact for push services (defaults to the app's address). See docs/REMINDERS.md.
 */

const enc = new TextEncoder();

// ── base64url ─────────────────────────────────────────────────────────────────

export function b64uToBytes(s) {
  const b64 = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** A P-256 key as JWK from a raw uncompressed public point (and optional private scalar). */
function jwkFrom(publicRaw, privateRaw) {
  if (publicRaw.length !== 65 || publicRaw[0] !== 4) throw new Error('bad_public_key');
  const jwk = { kty: 'EC', crv: 'P-256', x: bytesToB64u(publicRaw.slice(1, 33)), y: bytesToB64u(publicRaw.slice(33, 65)), ext: true };
  if (privateRaw) jwk.d = bytesToB64u(privateRaw);
  return jwk;
}

// ── VAPID keys ────────────────────────────────────────────────────────────────

/** A new VAPID key pair, both base64url (run once, then store as secrets). */
export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: bytesToB64u(pub), privateKey: jwk.d };
}

/** The `Authorization: vapid t=…, k=…` header for one push service origin. */
export async function vapidHeader(endpoint, { publicKey, privateKey, subject }, now = Date.now()) {
  const pub = b64uToBytes(publicKey);
  const key = await crypto.subtle.importKey('jwk', jwkFrom(pub, b64uToBytes(privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 3600, // push services refuse more than 24 h
    sub: subject,
  })));
  const unsigned = `${header}.${claims}`;
  // WebCrypto's ECDSA signature is already r||s (64 bytes), which is what JWS wants.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${bytesToB64u(sig)}, k=${publicKey}`;
}

// ── Payload encryption (RFC 8291) ─────────────────────────────────────────────

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

const RECORD_SIZE = 4096;

/**
 * Encrypts `payload` (string or bytes) for one subscription's keys { p256dh, auth }.
 * `fixed` ({ salt, asPublic, asPrivate }, raw bytes) is only for tests against the RFC's example.
 */
export async function encryptPayload(payload, { p256dh, auth }, fixed = null) {
  const uaPublic = b64uToBytes(p256dh);
  const authSecret = b64uToBytes(auth);
  const plain = typeof payload === 'string' ? enc.encode(payload) : payload;
  if (plain.length > RECORD_SIZE - 17 - 86) throw new Error('payload_too_big');

  let asPublic;
  let asPrivateKey;
  if (fixed) {
    asPublic = fixed.asPublic;
    asPrivateKey = await crypto.subtle.importKey('jwk', jwkFrom(fixed.asPublic, fixed.asPrivate), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    asPrivateKey = pair.privateKey;
  }
  const salt = fixed?.salt || crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // One record: the message, then 0x02 ("last record"), no padding.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plain, new Uint8Array([2]))));

  const head = new Uint8Array(16 + 4 + 1);
  head.set(salt, 0);
  new DataView(head.buffer).setUint32(16, RECORD_SIZE);
  head[20] = asPublic.length;
  return concat(head, asPublic, cipher);
}

// ── Sending ───────────────────────────────────────────────────────────────────

/** Push services this app sends to. Anything else is refused (a subscription is user input). */
const PUSH_HOSTS = [
  /(^|\.)push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

/** Is this a subscription we'd send to? { endpoint: https on a known push service, keys }. */
export function validSubscription(sub) {
  if (!sub || typeof sub !== 'object') return false;
  const { endpoint, keys } = sub;
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || !PUSH_HOSTS.some((re) => re.test(url.hostname))) return false;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return false;
  try {
    return b64uToBytes(keys.p256dh).length === 65 && b64uToBytes(keys.auth).length === 16;
  } catch {
    return false;
  }
}

export function vapidFrom(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT || 'https://debt-payoff-app.pages.dev',
  };
}

/**
 * Sends one message (an object, sent as JSON) to one subscription.
 * Returns { ok, gone, status }: `gone` means the device unsubscribed (404/410) and the
 * subscription should be forgotten.
 */
export async function sendPush(sub, message, vapid, { fetchImpl = fetch, ttl = 12 * 3600, urgency = 'normal' } = {}) {
  const body = await encryptPayload(JSON.stringify(message), sub.keys);
  let res;
  try {
    res = await fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(sub.endpoint, vapid),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: urgency,
      },
      body,
    });
  } catch {
    return { ok: false, gone: false, status: 0 };
  }
  return { ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410, status: res.status };
}

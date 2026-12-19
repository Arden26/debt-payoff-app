import { describe, it, expect } from 'vitest';
import {
  b64uToBytes, bytesToB64u, encryptPayload, generateVapidKeys, vapidHeader, validSubscription, sendPush,
} from '../../../server/webpush.js';

// RFC 8291 Appendix A: the worked example.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** What a browser does with a push: decrypt with its own private key (RFC 8291 in reverse). */
async function decrypt(body, uaPublicB64, uaPrivateB64, authB64) {
  const enc = new TextEncoder();
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  const uaPublic = b64uToBytes(uaPublicB64);
  const jwk = { kty: 'EC', crv: 'P-256', x: bytesToB64u(uaPublic.slice(1, 33)), y: bytesToB64u(uaPublic.slice(33)), d: uaPrivateB64 };
  const priv = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, priv, 256));
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
  const ikm = await hk(b64uToBytes(authB64), shared, info, 32);
  const cek = await hk(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hk(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  expect(plain[plain.length - 1]).toBe(2); // last-record delimiter
  return new TextDecoder().decode(plain.slice(0, -1));
}

describe('web push encryption (RFC 8291)', () => {
  it('matches the RFC worked example byte for byte', async () => {
    const body = await encryptPayload(RFC.plaintext, { p256dh: RFC.uaPublic, auth: RFC.auth }, {
      salt: b64uToBytes(RFC.salt), asPublic: b64uToBytes(RFC.asPublic), asPrivate: b64uToBytes(RFC.asPrivate),
    });
    expect(bytesToB64u(body)).toBe(RFC.body);
  });

  it('a fresh message decrypts on the device that subscribed', async () => {
    const msg = JSON.stringify({ title: 'Rent due tomorrow', body: '$1,200.00' });
    const body = await encryptPayload(msg, { p256dh: RFC.uaPublic, auth: RFC.auth });
    expect(await decrypt(body, RFC.uaPublic, RFC.uaPrivate, RFC.auth)).toBe(msg);
    // Every message gets its own salt and key.
    const again = await encryptPayload(msg, { p256dh: RFC.uaPublic, auth: RFC.auth });
    expect(bytesToB64u(again)).not.toBe(bytesToB64u(body));
  });
});

describe('VAPID', () => {
  it('signs a token for the push service origin that our public key verifies', async () => {
    const keys = await generateVapidKeys();
    expect(b64uToBytes(keys.publicKey)).toHaveLength(65);
    const now = Date.UTC(2026, 11, 19, 12);
    const header = await vapidHeader('https://web.push.apple.com/abc123', { ...keys, subject: 'mailto:x@example.com' }, now);
    const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(k).toBe(keys.publicKey);
    const [h, c, s] = token.split('.');
    const claims = JSON.parse(new TextDecoder().decode(b64uToBytes(c)));
    expect(claims).toEqual({ aud: 'https://web.push.apple.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:x@example.com' });
    const pub = await crypto.subtle.importKey('raw', b64uToBytes(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, b64uToBytes(s), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
});

describe('subscriptions', () => {
  const keys = { p256dh: RFC.uaPublic, auth: RFC.auth };
  it('only takes https endpoints on real push services, with proper keys', () => {
    expect(validSubscription({ endpoint: 'https://web.push.apple.com/QX', keys })).toBe(true);
    expect(validSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).toBe(true);
    expect(validSubscription({ endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/x', keys })).toBe(true);
    expect(validSubscription({ endpoint: 'https://evil.example.com/push', keys })).toBe(false);
    expect(validSubscription({ endpoint: 'http://web.push.apple.com/QX', keys })).toBe(false);
    expect(validSubscription({ endpoint: 'https://web.push.apple.com.evil.com/QX', keys })).toBe(false);
    expect(validSubscription({ endpoint: 'https://web.push.apple.com/QX', keys: { p256dh: 'abc', auth: RFC.auth } })).toBe(false);
    expect(validSubscription(null)).toBe(false);
  });

  it('sendPush posts encrypted bytes with VAPID and reports gone devices', async () => {
    const vapid = { ...(await generateVapidKeys()), subject: 'mailto:x@example.com' };
    const calls = [];
    const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(null, { status: calls.length === 1 ? 201 : 410 }); };
    const sub = { endpoint: 'https://web.push.apple.com/QX', keys };
    expect(await sendPush(sub, { title: 'Hi' }, vapid, { fetchImpl })).toEqual({ ok: true, gone: false, status: 201 });
    expect(calls[0].init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(calls[0].init.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    expect(await decrypt(calls[0].init.body, RFC.uaPublic, RFC.uaPrivate, RFC.auth)).toBe('{"title":"Hi"}');
    expect(await sendPush(sub, { title: 'Hi' }, vapid, { fetchImpl })).toEqual({ ok: false, gone: true, status: 410 });
  });
});

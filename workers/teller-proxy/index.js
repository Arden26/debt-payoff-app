/**
 * financeos-teller: the only place that holds Teller's client certificate (mTLS binding
 * TELLER_CERT). It has no public URL: FinanceOS's Pages Functions reach it through the
 * TELLER_PROXY service binding (functions/api/teller.js), and it only forwards read-only GETs
 * to api.teller.io.
 *
 * Deploy: upload the certificate (wrangler mtls-certificate upload --cert certificate.pem
 * --key private_key.pem --name teller), put its id in wrangler.toml here, then wrangler deploy.
 */
const json = (body, status) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.protocol !== 'https:' || url.hostname !== 'api.teller.io') {
      return json({ error: { code: 'bad_request', message: 'Only GET to api.teller.io' } }, 400);
    }
    if (!env.TELLER_CERT) return json({ error: { code: 'not_configured', message: 'No client certificate yet' } }, 503);
    const headers = new Headers();
    for (const h of ['Authorization', 'Accept']) if (request.headers.get(h)) headers.set(h, request.headers.get(h));
    return env.TELLER_CERT.fetch(url.toString(), { method: 'GET', headers });
  },
};

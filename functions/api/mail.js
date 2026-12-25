/**
 * /api/mail — bank alert emails. Signed-in only (_middleware.js).
 *
 * GET                                          → { google, links }
 * POST { action: 'connect', email, password }  → { links }  (app password; IMAP, read-only)
 *      { action: 'sync' }                      → { links, items }  (items not added yet)
 *      { action: 'claim', ids }                these items are in the data now
 *      { action: 'remove', address }           → { links }
 *      { action: 'google' }                    → { url }  Google's sign-in page
 * GET  ?code&state                             Google comes back here, then on to Settings
 *
 * Passwords and Google tokens are stored encrypted in D1 and never sent to the browser. Mail is
 * read, never changed, and only the amount, shop, card and date of an alert are kept.
 */
// @ts-ignore: built into the Workers runtime, no types installed
import { connect } from 'cloudflare:sockets';
import { handleMail } from '../../server/mail/api.js';

export const onRequest = ({ request, env, data }) => handleMail({
  request, env, userId: data.account.userId,
  openSocket: (host) => connect({ hostname: host, port: 993 }, { secureTransport: 'on', allowHalfOpen: false }),
});

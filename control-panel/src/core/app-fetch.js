// app-fetch.js — the fetch() every sync request in this app goes through.
//
// The vendored sync code calls the global fetch(). In the extension that is
// the browser's. In Electron's main process it is Node's, which announces
// itself with the user agent "node" and has nothing else in common with a
// browser's request. Firewalls in front of a self-hosted server treat the two
// differently: OutpostGuard, for one, counts any user agent shorter than ten
// characters as a bad bot and can ban the address it came from. So the
// extension could sync with a server that turned this app away.
//
// Electron's net.fetch uses Chromium's network stack instead, the same one
// the extension uses, and names both Chrome and this app in its user agent.
// It also follows the system proxy settings, which Node's fetch does not.
'use strict';

/**
 * Wraps Electron's net.fetch for shared/providers.js:
 *
 *  - Connection failures. net.fetch rejects with a plain Error such as
 *    "net::ERR_INTERNET_DISCONNECTED". providers.js recognizes the browser's
 *    TypeError "Failed to fetch" and turns it into words a person can use, so
 *    that is what it gets, with the original kept as `cause`.
 *  - Cookies. Profiles are separate accounts, possibly on one host, and are
 *    told apart only by their token. No cookie is stored or sent.
 *
 * @param {(url: string, init?: object) => Promise<Response>} netFetch
 */
export function createAppFetch(netFetch) {
  return async function appFetch(url, init) {
    try {
      return await netFetch(url, { ...init, credentials: 'omit' });
    } catch (e) {
      if (/^net::ERR_/.test(String((e && e.message) || ''))) {
        throw new TypeError('Failed to fetch', { cause: e });
      }
      throw e;
    }
  };
}

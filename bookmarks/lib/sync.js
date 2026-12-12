// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// sync.js — transport to the shared TabbySync sync destination.
// Reads/writes bookmarks-<syncName>.json via shared/providers.js, which
// abstracts over whichever backend is configured (self-hosted endpoint,
// GitHub Gist, or JSONBin.io). Optional AES-GCM on top, same as before.
// The "bookmarks-" prefix namespaces these files so they never collide with
// the tabs engine's "tabs-" files on the same destination.

import { encryptJSON, decryptJSON, isEncrypted } from './crypto.js';

// Keep this in sync with the same constant in the options page.
export const FILE_PREFIX = 'bookmarks-';

function fileName(cfg) {
  // Sanitize defensively here too, not just at the Options save point — this
  // is what actually reaches the server/Gist/bin, so it needs to be
  // filename-safe regardless of how syncName ended up in config.
  return FILE_PREFIX + self.TabbySyncConfig.sanitizeSyncName(cfg.syncName) + '.json';
}

// Same words as tabs/storage.js — test/encryption-downgrade.test.js holds the
// two together.
export const PLAINTEXT_REFUSED_MESSAGE = "Not read: the synced copy is not encrypted, but the password lock is on here. If you turned the lock off on another computer, turn it off here too. If you didn't, someone else may have written that file — save your password lock again in Options to replace it with an encrypted copy of this browser's data.";

export const NEED_PASS_MESSAGE = 'Your synced bookmarks are locked with a password. Type it under Password lock in Options to open them.';
export const BAD_PASS_MESSAGE = "Wrong password: it doesn't open your synced bookmarks. Use the one from your other computers. The locked copy is unchanged.";

// Words for people, in the language they chose (shared/i18n.js), where it is
// loaded. The Control Panel and the tests load this file without it, and get
// the English here, which is also the English in _locales/en.
function tr(key, en, subs = []) {
  const I = globalThis.self && self.TabbySyncI18n;
  if (I) return I.t(key, subs);
  return en.replace(/\$([1-9])/g, (m, d) => (subs[d - 1] != null ? String(subs[d - 1]) : ''));
}

// Returns the remote bookmark tree, or null if nothing stored yet.
export async function getRemote(cfg) {
  let r;
  try {
    r = await self.TabbySyncProviders.get(cfg, fileName(cfg));
  } catch (e) {
    // Rethrown as-is when it has a message: the provider layer's code and
    // `transient` flag decide whether a notification goes out.
    if (e && e.message) throw e;
    throw new Error(tr('sync_net_read', 'Network error contacting the sync destination: $1', [e]));
  }
  const text = (r && r.text != null) ? r.text.trim() : '';
  if (!text) return null;
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error(tr('sync_bad_json', 'Sync destination returned invalid JSON.')); }

  if (isEncrypted(payload)) {
    // Flagged, so Options can tell "locked, and this isn't the password" from
    // a server that didn't answer. Either way the locked copy is left alone.
    if (!cfg.passphrase) {
      const e = new Error(tr('sync_bm_need_pass', NEED_PASS_MESSAGE));
      e.needPass = true;
      throw e;
    }
    try {
      return await decryptJSON(payload, cfg.passphrase);
    } catch (err) {
      if (err && err.code === 'KDF_REFUSED') throw err;
      const e = new Error(tr('sync_bm_bad_pass', BAD_PASS_MESSAGE));
      e.badPass = true;
      throw e;
    }
  }
  // With the password lock on, a plaintext file is refused rather than
  // merged: otherwise anyone who can write to the destination skips the
  // encryption entirely and plants bookmarks (javascript: bookmarklets on the
  // bar included) that this device merges in and re-encrypts as its own.
  // Turning the lock on or off never reads through here — Options syncs with
  // the old passphrase first, then overwrites ('bmOverwrite').
  if (cfg.passphrase) {
    const e = new Error(tr('sync_plaintext_refused', PLAINTEXT_REFUSED_MESSAGE));
    e.plaintextRefused = true;
    throw e;
  }
  return payload;
}

// Writes the merged tree to the sync destination (encrypted if a passphrase is set).
export async function putRemote(cfg, tree) {
  const body = cfg.passphrase ? await encryptJSON(tree, cfg.passphrase) : tree;
  try {
    await self.TabbySyncProviders.put(cfg, fileName(cfg), JSON.stringify(body));
  } catch (e) {
    if (e && e.message) throw e;
    throw new Error(tr('sync_net_write', 'Network error writing to the sync destination: $1', [e]));
  }
  return true;
}

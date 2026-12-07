// TabbySync — Copyright (c) 2026 Ryan Gulliver. All rights reserved.
// Personal, non-commercial use only. No redistribution. See LICENSE.

// kdf-iterations.test.js — how many PBKDF2 rounds get written, and how many a
// file is allowed to ask for.
//
// Writing: tabs files go to 600,000 now, because every released tabs reader
// derives with the envelope's own `iter`. Bookmark files and settings backups
// stay at 200,000 in the v:1 format for one more release: readers before
// 1.6.19 ignore `iter`, so a 600,000 file would read as "wrong passphrase" on
// any device that hasn't updated yet. This release teaches them to read it.
//
// Reading: `iter` comes from the file, and the file comes from the sync
// destination. Unbounded, anyone who can write there could make every device
// spend minutes deriving a key. Out-of-range values are refused up front, with
// an error that says so rather than "wrong passphrase".

import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import { reply, installFetch } from './fake-fetch.js';

globalThis.self = globalThis;
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.chrome = { storage: { local: { get: async () => ({}), set: async () => {} } } };
globalThis.self.TabbySyncConfig = {
  getConfig: async () => ({ tabs: {} }),
  setConfig: async () => {},
  sanitizeSyncName: (n) => n || '',
};
await import('../shared/providers.js');
await import('../tabs/storage.js');
const TabbySync = globalThis.self.TabbySync;
const { encryptJSON, decryptJSON, MIN_ITERATIONS, MAX_ITERATIONS } = await import('../bookmarks/lib/crypto.js');
const { parseSettingsBackup, buildSettingsBackup, serializeSettingsBackup } = await import('../shared/settings-backup.js');

const PASS = 'correct horse battery staple';
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** An AES-GCM envelope derived at an arbitrary round count, the way an older or newer writer would. */
async function sealAt(iterations, plaintext) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(PASS), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

const BAD_ITERS = [1e9, MAX_ITERATIONS + 1, MIN_ITERATIONS - 1, 0, -600000, 600000.5, '600000', null, NaN, Infinity];

// ---- tabs -------------------------------------------------------------------

test('tabs: new files are written at 600,000 rounds and still open', async () => {
  const env = await TabbySync.encryptString(PASS, '{"hello":1}');
  assert.equal(env.iter, 600000);
  assert.equal(await TabbySync.decryptEnvelope(PASS, env), '{"hello":1}');
});

test('tabs: files written at 200,000 by earlier versions still open', async () => {
  const env = { app: 'TabbySync', enc: 'v1', cipher: 'AES-GCM', kdf: 'PBKDF2-SHA256', iter: 200000, ...(await sealAt(200000, 'old')) };
  assert.equal(await TabbySync.decryptEnvelope(PASS, env), 'old');
});

test('tabs: an out-of-range or malformed round count is refused before any key is derived', async () => {
  const sealed = await sealAt(200000, 'x');
  for (const iter of BAD_ITERS) {
    const started = Date.now();
    await assert.rejects(TabbySync.decryptEnvelope(PASS, { enc: 'v1', iter, ...sealed }),
      (e) => e.code === 'KDF_REFUSED' && /unusual key setting/.test(e.message), `iter=${String(iter)}`);
    assert.ok(Date.now() - started < 500, `iter=${String(iter)} should fail fast, not after deriving`);
  }
});

test('tabs: a planted round count reaches the user as itself, not as "wrong passphrase"', async () => {
  const settings = { provider: 'custom', baseUrl: 'https://example.com/tabbysync.php', token: 't', syncName: 'work', syncKey: 'work', passphrase: PASS };
  const planted = JSON.stringify({ app: 'TabbySync', enc: 'v1', iter: 1e9, ...(await sealAt(200000, '{}')) });
  const f = installFetch([reply({ status: 200, body: planted })]);
  try {
    await assert.rejects(TabbySync.pullRemote(settings), (e) => e.code === 'KDF_REFUSED' && !e.badPass);
  } finally { f.restore(); }
});

// ---- bookmarks + settings backups ----------------------------------------------

test('bookmarks: the writer stays on the v:1 format older devices can read (no iter, 200,000 rounds)', async () => {
  const env = await encryptJSON({ a: 1 }, PASS);
  assert.equal(env.v, 1);
  assert.equal(env.iter, undefined, 'readers before 1.6.19 ignore iter — writing a higher count would lock them out');
  // ...and it really is 200,000: an envelope sealed at that count by hand opens the same way.
  const manual = { enc: true, v: 1, ...(await sealAt(200000, '{"a":1}')) };
  assert.deepEqual(await decryptJSON(manual, PASS), { a: 1 });
});

test('bookmarks: the reader honours an envelope\'s iter, so the writer can be raised next release', async () => {
  const env = { enc: true, v: 2, iter: 600000, ...(await sealAt(600000, '{"b":2}')) };
  assert.deepEqual(await decryptJSON(env, PASS), { b: 2 });
});

test('bookmarks: an out-of-range or malformed round count is refused before any key is derived', async () => {
  const sealed = await sealAt(200000, '{}');
  for (const iter of BAD_ITERS) {
    await assert.rejects(decryptJSON({ enc: true, v: 2, iter, ...sealed }, PASS),
      (e) => e.code === 'KDF_REFUSED', `iter=${String(iter)}`);
  }
});

test('settings backup: a tampered round count says so, rather than "wrong passphrase"', async () => {
  const text = await serializeSettingsBackup(
    buildSettingsBackup({ stored: { 'sl.token': 'secret' }, includeSecrets: true }), PASS);
  const tampered = JSON.stringify({ ...JSON.parse(text), iter: 1e9 });
  await assert.rejects(parseSettingsBackup(tampered, PASS), (e) => e.code === 'KDF_REFUSED');
  // An honest file still opens, and a wrong passphrase is still called that.
  assert.equal((await parseSettingsBackup(text, PASS)).settings['sl.token'], 'secret');
  await assert.rejects(parseSettingsBackup(text, 'nope nope nope'), (e) => e.code === 'BAD_PASSPHRASE');
});

// lock-message.test.js — a locked server copy, read by this app: the error
// speaks of the profile's encryption passphrase (the extension's own wording
// points at its settings page, which this app doesn't have), and a profile
// that can't open the copy never writes to it.

import test from 'node:test';
import assert from 'node:assert/strict';

import { reply, installFetch } from '../../test/fake-fetch.js';
import { bm, tree } from '../../test/helpers.js';
import { encryptJSON } from '../vendor/bookmarks-lib/crypto.js';
import { loadVendored, getVendored } from '../src/core/provider-shim.js';
import * as remoteBookmarks from '../src/core/remote-bookmarks.js';
import * as remoteTabs from '../src/core/remote-tabs.js';
import { reword } from '../src/core/lock-message.js';

await loadVendored();

const PROFILE = { id: 'p1', provider: 'custom', serverUrl: 'https://example.com/tabbysync.php', token: 'tok', syncName: 'work', passphrase: '' };

async function withFetch(replies, fn) {
  const f = installFetch(replies);
  try { return await fn(f.calls); } finally { f.restore(); }
}

test('bookmarks locked, no passphrase in the profile: says where to add it', async () => {
  const envelope = await encryptJSON(tree([bm('a', 'A', 'https://a.example/')]), 'right one');
  await withFetch([reply({ body: JSON.stringify(envelope) })], async () => {
    await assert.rejects(remoteBookmarks.load(PROFILE), (e) =>
      e.needPass && /locked with a password\. Add it as the profile's encryption passphrase \(Edit profile\)/.test(e.message));
  });
});

test('bookmarks locked, wrong passphrase: says so, and save() writes nothing', async () => {
  const envelope = await encryptJSON(tree([bm('a', 'A', 'https://a.example/')]), 'right one');
  await withFetch([reply({ body: JSON.stringify(envelope) })], async (calls) => {
    await assert.rejects(remoteBookmarks.save({ ...PROFILE, passphrase: 'wrong one' }, tree([]), null), (e) =>
      e.badPass && /encryption passphrase doesn't open its bookmarks.*the locked copy is unchanged/.test(e.message));
    assert.deepEqual(calls.map((c) => c.method), ['GET']);
  });
});

test('tab lists locked: the same, in the same words', async () => {
  const T = getVendored().TabbySync;
  const env = await T.encryptString('right one', JSON.stringify({ app: 'TabbySync', version: 1, groups: [], deleted: {} }));
  await withFetch([reply({ body: JSON.stringify(env) })], async () => {
    await assert.rejects(remoteTabs.load(PROFILE), (e) => e.needPass && /tab lists are locked with a password/.test(e.message));
  });
  await withFetch([reply({ body: JSON.stringify(env) })], async (calls) => {
    await assert.rejects(remoteTabs.save({ ...PROFILE, passphrase: 'wrong' }, T.emptyState()), (e) => e.badPass);
    assert.deepEqual(calls.map((c) => c.method), ['GET']);
  });
});

test('any other error passes through untouched', () => {
  const e = new Error('Network error contacting the sync destination');
  assert.equal(reword(e, 'bookmarks'), e);
});

// app-fetch.test.js — the network layer the sync code runs on in this app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createAppFetch } from '../src/core/app-fetch.js';
import { load } from '../src/core/remote-bookmarks.js';

const PROFILE = { provider: 'custom', serverUrl: 'https://example.test/tabbysync.php', token: 't', syncName: 'work' };

async function withFetch(impl, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

test('the request passes through unchanged, without cookies', async () => {
  let seen;
  const f = createAppFetch(async (url, init) => { seen = { url, init }; return 'reply'; });
  const headers = { Authorization: 'Bearer t', 'If-Match': '"x"' };
  assert.equal(await f('https://example.test/', { method: 'PUT', headers, body: '{}', cache: 'no-store' }), 'reply');
  assert.deepEqual(seen, {
    url: 'https://example.test/',
    init: { method: 'PUT', headers, body: '{}', cache: 'no-store', credentials: 'omit' },
  });
});

test('a connection failure reaches the person in plain words', async () => {
  const f = createAppFetch(async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); });
  await withFetch(f, () => assert.rejects(load(PROFILE), (e) => {
    assert.equal(e.code, 'OFFLINE');
    assert.doesNotMatch(e.message, /net::|Failed to fetch/);
    return true;
  }));
});

test('any other failure keeps its own message', async () => {
  const boom = new Error('something else');
  await assert.rejects(createAppFetch(async () => { throw boom; })('https://example.test/'), (e) => e === boom);
});

test('main installs it before the sync code loads', async () => {
  const main = await readFile(new URL('../main.cjs', import.meta.url), 'utf8');
  const install = main.indexOf('globalThis.fetch = core.createAppFetch(');
  assert.ok(install > 0, 'main.cjs no longer installs the Chromium fetch');
  assert.ok(install < main.indexOf('await core.loadVendored()'));
});
